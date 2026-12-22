/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Flashwright: the warm session, a background process that keeps a runner process ready for the
 * next run and hands the browser of one run's workers to the next run's (see session.ts). Each run
 * must behave exactly like a run without the session. It is on by default outside CI; the test
 * fixtures turn it off, and these tests turn it on.
 */

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

import { test, expect, parseTestRunnerOutput } from './playwright-test-fixtures';

import type { AddressInfo } from 'net';

/**
 * A session lives in the system temp directory and outlasts the test; give every test its own,
 * with a short path (sockets have a length limit), and let the session exit soon after.
 */
let tmpDir: string;
test.beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-session-'));
});
test.afterEach(async () => {
  /** The session removes its socket when it exits. */
  await expect.poll(hasSession, { timeout: 20000 }).toBe(false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
const env = () => ({ TMPDIR: tmpDir, FLASHWRIGHT_SESSION: '1', FLASHWRIGHT_SESSION_TIMEOUT: '3' });
const hasSession = () => {
  try {
    return fs.readdirSync(path.join(tmpDir, `fw-${os.userInfo().uid}`)).some(file => file.endsWith('.sock'));
  } catch {
    return false;
  }
};

async function startServer() {
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<title>app</title>`);
  });
  await new Promise<void>(f => server.listen(0, '127.0.0.1', f));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

/**
 * Prints the browser's process id, checks that nothing is left from an earlier run, and leaves
 * something behind for the next one.
 */
const files = (baseURL: string, name: string) => ({
  'playwright.config.js': `module.exports = { workers: 1, use: { baseURL: '${baseURL}' } };`,
  'a.spec.ts': `
    import { test, expect } from '@playwright/test';
    test('${name}', async ({ page, browser, context }) => {
      const cdp = await browser.newBrowserCDPSession();
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      console.log('%%browser ' + processInfo.find(p => p.type === 'browser').id);
      await page.goto('/');
      await expect(page).toHaveTitle('app');
      expect(await page.evaluate(() => localStorage.getItem('previous'))).toBe(null);
      expect(await context.cookies()).toEqual([]);
      expect(context.pages()).toEqual([page]);
      await page.evaluate(() => localStorage.setItem('previous', 'run'));
      await context.addCookies([{ name: 'previous', value: 'run', url: '${baseURL}' }]);
    });
  `,
});

test('the next run takes over the browser, reset', async ({ runInlineTest }) => {
  const server = await startServer();
  try {
    const browsers: string[] = [];
    for (const name of ['first', 'second', 'third']) {
      const result = await runInlineTest(files(server.url, name), {}, env());
      expect(result.exitCode).toBe(0);
      expect(result.passed).toBe(1);
      expect(result.output).toContain(name);
      browsers.push(...result.outputLines.filter(line => line.startsWith('browser ')));
    }
    expect(browsers).toHaveLength(3);
    /** The first run started the session, which took its browser; the others ran in it. */
    expect(new Set(browsers).size).toBe(1);
  } finally {
    server.close();
  }
});

/** Flashwright: the same worker index in another run must start with a cold HTTP cache. */
test('should clear the HTTP cache before handing the browser to another run', async ({ runInlineTest, server }) => {
  let requests = 0;
  server.setRoute('/asset.js', (_req, res) => {
    res.writeHead(200, { 'Cache-Control': 'max-age=3600', 'Content-Type': 'application/javascript' });
    res.end('document.title = "' + ++requests + '"');
  });
  const browsers: string[] = [];
  for (const run of [1, 2]) {
    const result = await runInlineTest(
      {
        'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        test.use({ reuseHttpCache: true });
        for (const name of ['first', 'second']) {
          test(name, async ({ page, browser }) => {
            const cdp = await browser.newBrowserCDPSession();
            const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
            console.log('%%browser ' + processInfo.find(p => p.type === 'browser').id);
            await page.goto('${server.EMPTY_PAGE}');
            await page.addScriptTag({ url: '/asset.js' });
            await expect(page).toHaveTitle('${run}');
          });
        }
      `,
      },
      { workers: 1 },
      env()
    );
    expect(result.exitCode).toBe(0);
    expect(result.passed).toBe(2);
    browsers.push(...result.outputLines.filter(line => line.startsWith('browser ')));
  }
  expect(requests).toBe(2);
  expect(browsers).toHaveLength(4);
  expect(new Set(browsers).size).toBe(1);
});

test('the next run takes over a browser that the workers of a process share', async ({ runInlineTest }) => {
  const server = await startServer();
  try {
    const browsers: string[] = [];
    for (const name of ['first', 'second', 'third']) {
      const run = files(server.url, name);
      const result = await runInlineTest(
        {
          'playwright.config.js': `module.exports = { workers: 2, workersPerProcess: 2, use: { baseURL: '${server.url}' } };`,
          'a.spec.ts': run['a.spec.ts'],
          'b.spec.ts': run['a.spec.ts'],
        },
        {},
        env()
      );
      expect(result.exitCode).toBe(0);
      expect(result.passed).toBe(2);
      browsers.push(...result.outputLines.filter(line => line.startsWith('browser ')));
    }
    expect(browsers).toHaveLength(6);
    /** One browser, with a recycled context for each worker, reset between runs. */
    expect(new Set(browsers).size).toBe(1);
  } finally {
    server.close();
  }
});

test('reports failures and output like a run without the session', async ({ runInlineTest }) => {
  const test = `
    import { test, expect } from '@playwright/test';
    test('passes', async ({ page }) => {
      console.log('%%from the test');
    });
    test('fails', async ({ page }) => {
      await page.setContent('<div>actual</div>');
      await expect(page.locator('div')).toHaveText('expected', { timeout: 1000 });
    });
  `;
  for (let i = 0; i < 2; i++) {
    const result = await runInlineTest({ 'a.spec.ts': test }, { workers: 1 }, env());
    expect(result.exitCode).toBe(1);
    expect(result.passed).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.outputLines).toEqual(['from the test']);
    expect(result.output).toContain(`Expected: "expected"`);
    expect(result.output).toContain(`Received: "actual"`);
  }
});

test('reports an interrupted test like a run without the session', async ({ interactWithTestRunner }) => {
  test.skip(process.platform === 'win32', 'No sending SIGINT on Windows');
  /** The first run hands its browser over before it reports the test, the second runs in the session. */
  for (let i = 0; i < 2; i++) {
    const testProcess = await interactWithTestRunner(
      {
        'a.test.ts': `
        import { test, expect } from '@playwright/test';
        test('interrupted', async ({ page }) => {
          await page.setContent('<div>Click me</div>');
          const promise = page.click('text=Missing');
          await new Promise(f => setTimeout(f, 100));
          console.log('\\n%%SEND-SIGINT%%');
          await promise;
        });
      `,
      },
      { workers: 1 },
      env()
    );
    await testProcess.waitForOutput('%%SEND-SIGINT%%');
    process.kill(-testProcess.process.pid!, 'SIGINT');
    const { exitCode } = await testProcess.exited;
    expect(exitCode).toBe(130);
    const result = parseTestRunnerOutput(testProcess.output);
    expect(result.interrupted).toBe(1);
    expect(result.output).toContain(`const promise = page.click('text=Missing');`);
  }
});

test('reports what a worker fixture does in its teardown like a run without the session', async ({ runInlineTest }) => {
  /**
   * A run in the session ends without waiting for its workers when nothing they have left to do
   * can change its outcome; a worker fixture of the project's own can.
   */
  for (let i = 0; i < 2; i++) {
    const result = await runInlineTest(
      {
        'a.spec.ts': `
        import { test as base, expect } from '@playwright/test';
        const test = base.extend<{}, { workerFixture: void }>({
          workerFixture: [async ({}, use) => {
            await use();
            await new Promise(f => setTimeout(f, 100));
            console.log('%%teardown');
            throw new Error('teardown failed');
          }, { scope: 'worker' }],
        });
        test('passes', async ({ page, workerFixture }) => {});
      `,
      },
      { workers: 1 },
      env()
    );
    expect(result.exitCode).toBe(1);
    expect(result.passed).toBe(1);
    expect(result.outputLines).toEqual(['teardown']);
    expect(result.output).toContain('teardown failed');
  }
});

test('force-kills a worker that replaced process.exit like a run without the session', async ({ runInlineTest }) => {
  for (let i = 0; i < 2; i++) {
    const result = await runInlineTest(
      {
        'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        test('passes', async ({ page }) => {
          process.exit = (() => {}) as any;
          setInterval(() => {}, 1000);
        });
      `,
      },
      { workers: 1 },
      { ...env(), PWTEST_CHILD_PROCESS_TIMEOUT: '2000' }
    );
    expect(result.exitCode).toBe(1);
    expect(result.passed).toBe(1);
    expect(result.output).toContain('process did not exit within 2000ms after stop, force-killed it');
  }
});

test('picks up changed tests and configs', async ({ runInlineTest }) => {
  for (const value of ['one', 'two']) {
    const result = await runInlineTest(
      {
        'playwright.config.js': `module.exports = { workers: 1, metadata: { value: '${value}' } };`,
        'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        test('test', async ({ page }) => {
          console.log('%%' + test.info().config.metadata.value + ' ${value}');
        });
      `,
      },
      {},
      env()
    );
    expect(result.exitCode).toBe(0);
    expect(result.outputLines).toEqual([`${value} ${value}`]);
  }
});

test('a run with a different environment runs on its own', async ({ runInlineTest }) => {
  for (const value of ['one', 'two', 'two']) {
    const result = await runInlineTest(
      {
        'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        test('test', async ({ page }) => {
          await page.setContent('<div>hi</div>');
          console.log('%%' + process.env.MY_VALUE);
        });
      `,
      },
      { workers: 1 },
      { ...env(), MY_VALUE: value }
    );
    expect(result.exitCode).toBe(0);
    expect(result.outputLines).toEqual([value]);
  }
});

/** Flashwright: an evicted browser must exit while the session is still serving other runs. */
async function expectBrowserGone(pid: number) {
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0);
        return 'running';
      } catch (error) {
        return error.code;
      }
    })
    .toBe('ESRCH');
  expect(hasSession()).toBe(true);
}

test('evicts the oldest idle environment but keeps alternating runs warm', async ({ runInlineTest }) => {
  const server = await startServer();
  const run = async (value: string) => {
    const result = await runInlineTest(files(server.url, value), {}, { ...env(), MY_VALUE: value, FLASHWRIGHT_SESSION_TIMEOUT: '8' });
    expect(result.exitCode).toBe(0);
    expect(result.outputLines).toHaveLength(1);
    return Number(result.outputLines[0].split(' ')[1]);
  };
  try {
    const a = await run('A');
    await run('B');
    expect(await run('A')).toBe(a);
    await run('C');
    expect(await run('A')).toBe(a);
    await run('D');
    await run('E');
    await run('F');
    await expectBrowserGone(a);
  } finally {
    server.close();
  }
});

test('a run outlives its evicted environment and its late browser is discarded', async ({ startCLICommand, server }) => {
  server.setContent('/', '<title>app</title>', 'text/html');
  const run = (value: string) =>
    startCLICommand(
      files(server.PREFIX, value),
      'test',
      ['--reporter=list', '--output=' + value],
      {},
      {
        ...env(),
        MY_VALUE: value,
        FLASHWRIGHT_SESSION_TIMEOUT: '8',
      }
    );
  const first = await run('A');
  await first.cleanExit();
  const blocked = new Promise<http.ServerResponse>(resolve => server.setRoute('/', (_req, res) => resolve(res)));
  const active = await run('A');
  const response = await blocked;
  server.setContent('/', '<title>app</title>', 'text/html');
  try {
    await active.waitForOutput('%%browser ');
    expect(active.outputLines()).toEqual(first.outputLines());
    for (const value of ['B', 'C', 'D']) {
      await (await run(value)).cleanExit();
    }
  } finally {
    response.end('<title>app</title>');
  }
  await active.cleanExit();
  await expectBrowserGone(Number(active.outputLines()[0].split(' ')[1]));
});

/** Records the process id of every runner that a session prepares. */
function recordRunners() {
  const directory = path.join(tmpDir, 'runners');
  fs.mkdirSync(directory);
  const recorder = path.join(tmpDir, 'recorder.js');
  fs.writeFileSync(
    recorder,
    `
    if (process.env.FLASHWRIGHT_SESSION_ROLE === 'warm')
      require('fs').writeFileSync(${JSON.stringify(directory)} + '/' + process.pid, process.env.MY_VALUE);
  `
  );
  /** The values of the runs that a prepared runner is waiting for. */
  const waiting = () =>
    fs
      .readdirSync(directory)
      .filter(pid => {
        try {
          process.kill(+pid, 0);
          return true;
        } catch {
          return false;
        }
      })
      .map(pid => fs.readFileSync(path.join(directory, pid), 'utf8'))
      .sort();
  return { waiting, env: { NODE_OPTIONS: `--require ${recorder}` } };
}

const printsBrowser = {
  'a.spec.ts': `
    import { test } from '@playwright/test';
    test('test', async ({ browser, page }) => {
      const cdp = await browser.newBrowserCDPSession();
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      console.log('%%browser ' + processInfo.find(p => p.type === 'browser').id);
    });
  `,
};

test(
  'keeps only the last few environments ready',
  { annotation: { type: 'issue', description: 'https://github.com/xcodebeast/flashwright/issues/12' } },
  async ({ runInlineTest }) => {
    const runners = recordRunners();
    const run = async (value: string) => {
      const result = await runInlineTest(
        printsBrowser,
        { workers: 1 },
        { ...env(), ...runners.env, FLASHWRIGHT_SESSION_TIMEOUT: '8', MY_VALUE: value }
      );
      expect(result.exitCode).toBe(0);
      return result.outputLines[0];
    };
    for (const [value, expected] of [
      ['1', ['1']],
      ['2', ['1', '2']],
      ['3', ['1', '2', '3']],
      ['4', ['2', '3', '4']],
      ['5', ['3', '4', '5']],
    ] as const) {
      await run(value);
      await expect.poll(runners.waiting).toEqual(expected);
    }
    /** The ones it keeps still hand their browser from run to run, and a run makes its kind recent. */
    const browser = await run('3');
    await expect.poll(runners.waiting).toEqual(['3', '4', '5']);
    await run('6');
    await expect.poll(runners.waiting).toEqual(['3', '5', '6']);
    expect(await run('3')).toBe(browser);
  }
);

test('an environment that is no longer used goes while others keep the session alive', async ({ runInlineTest }) => {
  const runners = recordRunners();
  const run = async (value: string) => {
    const result = await runInlineTest(printsBrowser, { workers: 1 }, { ...env(), ...runners.env, MY_VALUE: value });
    expect(result.exitCode).toBe(0);
  };
  await run('old');
  await run('new');
  await expect.poll(runners.waiting).toEqual(['new', 'old']);
  await expect(async () => {
    await run('new');
    await expect.poll(runners.waiting, { timeout: 1000 }).toEqual(['new']);
  }).toPass({ intervals: [500], timeout: 15000 });
  expect(hasSession()).toBe(true);
});

test('is on by default, except in CI, under a debugger or when turned off', async ({ runInlineTest }) => {
  const cases = [
    { env: {}, session: true },
    { env: { CI: '1' }, session: false },
    { env: { CI: '1', FLASHWRIGHT_SESSION: '1' }, session: true },
    { env: { FLASHWRIGHT_SESSION: '0' }, session: false },
    { env: { NODE_OPTIONS: '--inspect=0' }, session: false },
  ];
  for (const { env: caseEnv, session } of cases) {
    const result = await runInlineTest(
      {
        'a.spec.ts': `
        import { test } from '@playwright/test';
        test('test', async () => {});
      `,
      },
      { workers: 1 },
      { TMPDIR: tmpDir, FLASHWRIGHT_SESSION: undefined, FLASHWRIGHT_SESSION_TIMEOUT: '1', ...caseEnv }
    );
    expect(result.exitCode).toBe(0);
    expect(hasSession(), JSON.stringify(caseEnv)).toBe(session);
    await expect.poll(hasSession, { timeout: 20000 }).toBe(false);
  }
});

test('a first run that outlasts the idle timeout keeps its session', async ({ runInlineTest }) => {
  const browsers: string[] = [];
  for (const wait of [4000, 0]) {
    const result = await runInlineTest(
      {
        'a.spec.ts': `
        import { test } from '@playwright/test';
        test('test', async ({ browser, page }) => {
          const cdp = await browser.newBrowserCDPSession();
          const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
          console.log('%%browser ' + processInfo.find(p => p.type === 'browser').id);
          await new Promise(f => setTimeout(f, ${wait}));
        });
      `,
      },
      { workers: 1 },
      { ...env(), FLASHWRIGHT_SESSION_TIMEOUT: '2' }
    );
    expect(result.exitCode).toBe(0);
    browsers.push(...result.outputLines);
  }
  expect(browsers).toHaveLength(2);
  expect(new Set(browsers).size).toBe(1);
});

test('two runs that arrive while the warm runner loads each run once', async ({ startCLICommand }) => {
  /** Keeps the warm runner from finishing its loading while the hold file exists. */
  const hold = path.join(tmpDir, 'hold');
  const held = path.join(tmpDir, 'held');
  const gate = path.join(tmpDir, 'gate.js');
  fs.writeFileSync(
    gate,
    `
    const fs = require('fs');
    if (process.env.FLASHWRIGHT_SESSION_ROLE === 'warm' && fs.existsSync(${JSON.stringify(hold)})) {
      fs.writeFileSync(${JSON.stringify(held)}, '');
      while (fs.existsSync(${JSON.stringify(hold)}))
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  `
  );
  const runEnv = { ...env(), FLASHWRIGHT_SESSION_TIMEOUT: '12', NODE_OPTIONS: `--require ${gate}` };
  const files = {
    'playwright.config.js': `module.exports = { workers: 1 };`,
    'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      test('apple', async () => {
        console.log('%%ran apple');
      });
      test('orange', async () => {
        console.log('%%ran orange');
        expect(1).toBe(2);
      });
    `,
  };
  const noFiles = { 'package.json': undefined, 'tsconfig.json': undefined };
  const run = (files: any, name: string) =>
    startCLICommand(files, 'test', ['--grep', name, '--output', `out-${name}`, '--reporter', 'line'], {}, runEnv);

  fs.writeFileSync(hold, '');
  const seed = await run(files, 'apple');
  expect((await seed.exited).exitCode).toBe(0);
  /** The session now prepares the next runner, which waits for the hold to go. */
  await expect.poll(() => fs.existsSync(held), { timeout: 20000 }).toBe(true);

  const runs = { apple: await run(noFiles, 'apple'), orange: await run(noFiles, 'orange') };
  /**
   * One of them has the held runner; the other must not wait for it. Both would run cold once the
   * idle session exits, which hides the problem: the first must finish well before.
   */
  const first = await Promise.race([
    ...Object.entries(runs).map(([name, child]) => child.exited.then(() => name)),
    new Promise(f => setTimeout(() => f('none'), 9000)),
  ]);
  fs.rmSync(hold);
  const exitCodes = Object.fromEntries(await Promise.all(Object.entries(runs).map(async ([name, child]) => [name, (await child.exited).exitCode])));
  expect(first).not.toBe('none');
  expect(exitCodes).toEqual({ apple: 0, orange: 1 });
  expect(runs.apple.outputLines()).toEqual(['ran apple']);
  expect(runs.orange.outputLines()).toEqual(['ran orange']);
});
