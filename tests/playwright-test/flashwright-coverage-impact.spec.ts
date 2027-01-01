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

import fs from 'fs';

import { test, expect } from './playwright-test-fixtures';

test.slow();

const kAppFiles = {
  '.gitignore': `report.json\ntest-coverage.json\ntest-results/\npackage.json\ntsconfig.json\n`,
  'src/app.js': [
    `window.APP_VERSION = 1;`,
    ``,
    `window.greet = function greet() {`,
    `  const msg = 'hello';`,
    `  return msg + ' v' + window.APP_VERSION;`,
    `};`,
    ``,
    `window.farewell = function farewell() {`,
    `  const msg = 'goodbye';`,
    `  return msg + ' v' + window.APP_VERSION;`,
    `};`,
    ``,
  ].join('\n'),
  'styles.css': `body { color: black; }\n`,
  'index.html': `<!doctype html><html><head><link rel="stylesheet" href="/styles.css"><script src="/src/app.js"></script></head><body>ok</body></html>`,
  'server-fixture.ts': `
    import http from 'http';
    import fs from 'fs';
    import path from 'path';
    import { test as base } from '@playwright/test';

    export const test = base.extend<{}, { appUrl: string }>({
      appUrl: [async ({}, use) => {
        const root = __dirname;
        const server = http.createServer((req, res) => {
          const urlPath = (req.url || '/').split('?')[0];
          const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\\//, '');
          const filePath = path.join(root, rel);
          if (!fs.existsSync(filePath)) {
            res.statusCode = 404;
            res.end('not found');
            return;
          }
          const ext = path.extname(filePath);
          const type = ext === '.js' ? 'application/javascript' : ext === '.css' ? 'text/css' : ext === '.map' ? 'application/json' : 'text/html';
          res.setHeader('Content-Type', type);
          res.end(fs.readFileSync(filePath));
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address() as { port: number };
        await use('http://127.0.0.1:' + addr.port);
        await new Promise<void>(resolve => server.close(() => resolve()));
      }, { scope: 'worker' }],
    });
    export { expect } from '@playwright/test';
  `,
  'greet.spec.ts': `
    import { test, expect } from './server-fixture';
    test('calls greet', async ({ page, appUrl }) => {
      await page.goto(appUrl);
      const out = await page.evaluate(() => (window as any).greet());
      expect(out).toContain('hello');
    });
  `,
  'farewell.spec.ts': `
    import { test, expect } from './server-fixture';
    test('calls farewell', async ({ page, appUrl }) => {
      await page.goto(appUrl);
      const out = await page.evaluate(() => (window as any).farewell());
      expect(out).toContain('goodbye');
    });
  `,
};

test('selects only tests that executed the modified app function', async ({ runInlineTest, git, writeFiles }, testInfo) => {
  await writeFiles(kAppFiles);
  git('add .');
  git('commit -m init');

  /** Off by default: no test-coverage.json is written. */
  const defaultRun = await runInlineTest({});
  expect(defaultRun.exitCode).toBe(0);
  expect(fs.existsSync(testInfo.outputPath('test-coverage.json'))).toBe(false);

  /** Record coverage with --record-coverage. */
  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);
  expect(recordRun.passed).toBe(2);
  expect(fs.existsSync(testInfo.outputPath('test-coverage.json'))).toBe(true);

  /** Edit only greet(): only greet.spec.ts should run. */
  await writeFiles({
    'src/app.js': kAppFiles['src/app.js'].replace(`const msg = 'hello';`, `const msg = 'hello world';`),
  });
  const greetOnly = await runInlineTest({}, { 'only-changed': true });
  expect(greetOnly.exitCode).toBe(0);
  expect(greetOnly.passed).toBe(1);
  expect(greetOnly.output).toContain('greet.spec.ts');
  expect(greetOnly.output).not.toContain('farewell.spec.ts');

  /** Revert and edit only farewell(): only farewell.spec.ts should run. */
  await writeFiles({
    'src/app.js': kAppFiles['src/app.js'].replace(`const msg = 'goodbye';`, `const msg = 'goodbye world';`),
  });
  const farewellOnly = await runInlineTest({}, { 'only-changed': true });
  expect(farewellOnly.exitCode).toBe(0);
  expect(farewellOnly.passed).toBe(1);
  expect(farewellOnly.output).toContain('farewell.spec.ts');
  expect(farewellOnly.output).not.toContain('greet.spec.ts');
});

test('selects all tests loading a file when top-level code changes', async ({ runInlineTest, git, writeFiles }) => {
  await writeFiles(kAppFiles);
  git('add .');
  git('commit -m init');

  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);
  expect(recordRun.passed).toBe(2);

  /** Edit top-level constant outside any function: both tests loaded src/app.js. */
  await writeFiles({
    'src/app.js': kAppFiles['src/app.js'].replace(`window.APP_VERSION = 1;`, `window.APP_VERSION = 2;`),
  });
  const topLevelRun = await runInlineTest({}, { 'only-changed': true });
  expect(topLevelRun.exitCode).toBe(0);
  expect(topLevelRun.passed).toBe(2);
  expect(topLevelRun.output).toContain('greet.spec.ts');
  expect(topLevelRun.output).toContain('farewell.spec.ts');
});

test('falls back to running all tests on unknown non-JS changes like CSS', async ({ runInlineTest, git, writeFiles }) => {
  await writeFiles(kAppFiles);
  git('add .');
  git('commit -m init');

  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);

  await writeFiles({
    'styles.css': `body { color: blue; }\n`,
  });
  const cssRun = await runInlineTest({}, { 'only-changed': true });
  expect(cssRun.exitCode).toBe(0);
  expect(cssRun.passed).toBe(2);
});

test('runs newly added tests and tests that failed during recording', async ({ runInlineTest, git, writeFiles }) => {
  await writeFiles({
    ...kAppFiles,
    'flaky.spec.ts': `
      import { test, expect } from './server-fixture';
      test('fails during record', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        expect(process.env.MAKE_PASS).toBe('1');
      });
    `,
  });
  git('add .');
  git('commit -m init');

  /** Record run: greet & farewell pass, flaky fails so it is not recorded. */
  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.passed).toBe(2);
  expect(recordRun.failed).toBe(1);

  /** Add a new test and edit greet(): greet + flaky (unrecorded) + new should run, not farewell. */
  await writeFiles({
    'src/app.js': kAppFiles['src/app.js'].replace(`const msg = 'hello';`, `const msg = 'hello again';`),
    'new.spec.ts': `
      import { test, expect } from './server-fixture';
      test('brand new test', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        expect(true).toBe(true);
      });
    `,
  });
  const selectedRun = await runInlineTest({}, { 'only-changed': true }, { MAKE_PASS: '1' });
  expect(selectedRun.exitCode).toBe(0);
  expect(selectedRun.passed).toBe(3);
  expect(selectedRun.output).toContain('greet.spec.ts');
  expect(selectedRun.output).toContain('flaky.spec.ts');
  expect(selectedRun.output).toContain('new.spec.ts');
  expect(selectedRun.output).not.toContain('farewell.spec.ts');
});

test('maps bundled scripts back to original source files via inline source maps', async ({ runInlineTest, git, writeFiles }) => {
  /**
   * Build a 2-file bundle with a valid Source Map v3 where:
   * - line 1..3 of bundle.js maps 1:1 to src/alpha.ts lines 1..3
   * - line 4..6 of bundle.js maps 1:1 to src/beta.ts lines 1..3
   */
  const alphaSrc = [`function alpha() {`, `  return 'alpha-1';`, `}`].join('\n');
  const betaSrc = [`function beta() {`, `  return 'beta-1';`, `}`].join('\n');
  const rawMap = {
    version: 3,
    sources: ['src/alpha.ts', 'src/beta.ts'],
    /**
     * VLQ mappings:
     * Line 0: col 0 -> src 0, line 0, col 0  => AAAA
     * Line 1: col 0 -> src 0, line 1, col 0  => AACA
     * Line 2: col 0 -> src 0, line 2, col 0  => AACA
     * Line 3: col 0 -> src 1, line 0, col 0  => ACFA (src +1, line -2 -> F = -2 in VLQ? Let's encode cleanly!)
     */
    mappings: '',
  };
  /** Encode exact VLQ mappings for 6 lines. */
  const encodeVlq = (n: number) => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let v = n < 0 ? (-n << 1) + 1 : n << 1;
    let out = '';
    do {
      let digit = v & 31;
      v >>>= 5;
      if (v > 0) {
        digit |= 32;
      }
      out += chars[digit];
    } while (v > 0);
    return out;
  };
  const segs: [number, number, number][] = [
    [0, 0, 0],
    [0, 1, 0],
    [0, 2, 0],
    [1, 0, 0],
    [1, 1, 0],
    [1, 2, 0],
  ];
  let prevSrc = 0;
  let prevLine = 0;
  let prevCol = 0;
  rawMap.mappings = segs
    .map(([s, l, c]) => {
      const part = encodeVlq(0) + encodeVlq(s - prevSrc) + encodeVlq(l - prevLine) + encodeVlq(c - prevCol);
      prevSrc = s;
      prevLine = l;
      prevCol = c;
      return part;
    })
    .join(';');

  const mapBase64 = Buffer.from(JSON.stringify(rawMap), 'utf8').toString('base64');
  const bundleJs = [
    alphaSrc,
    betaSrc,
    `window.alpha = alpha; window.beta = beta;`,
    `//# sourceMappingURL=data:application/json;base64,${mapBase64}`,
  ].join('\n');

  await writeFiles({
    '.gitignore': kAppFiles['.gitignore'],
    'server-fixture.ts': kAppFiles['server-fixture.ts'],
    'src/alpha.ts': alphaSrc + '\n',
    'src/beta.ts': betaSrc + '\n',
    'dist/bundle.js': bundleJs + '\n',
    'index.html': `<!doctype html><html><head><script src="/dist/bundle.js"></script></head><body>ok</body></html>`,
    'alpha.spec.ts': `
      import { test, expect } from './server-fixture';
      test('uses alpha', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        expect(await page.evaluate(() => (window as any).alpha())).toBe('alpha-1');
      });
    `,
    'beta.spec.ts': `
      import { test, expect } from './server-fixture';
      test('uses beta', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        expect(await page.evaluate(() => (window as any).beta())).toBe('beta-1');
      });
    `,
  });
  git('add .');
  git('commit -m init');

  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);
  expect(recordRun.passed).toBe(2);

  /** Edit src/alpha.ts: only alpha.spec.ts should be selected. */
  await writeFiles({
    'src/alpha.ts': alphaSrc.replace('alpha-1', 'alpha-2') + '\n',
  });
  const alphaOnly = await runInlineTest({}, { 'only-changed': true });
  expect(alphaOnly.exitCode).toBe(0);
  expect(alphaOnly.passed).toBe(1);
  expect(alphaOnly.output).toContain('alpha.spec.ts');
  expect(alphaOnly.output).not.toContain('beta.spec.ts');
});

test('respects testCoverageFile: null', async ({ runInlineTest, git, writeFiles }, testInfo) => {
  await writeFiles({
    ...kAppFiles,
    'playwright.config.ts': `
      export default { testCoverageFile: null };
    `,
  });
  git('add .');
  git('commit -m init');

  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);
  expect(fs.existsSync(testInfo.outputPath('test-coverage.json'))).toBe(false);
});

test('selects all loaders on pure top-level insertion right after a function closing brace', async ({ runInlineTest, git, writeFiles }) => {
  await writeFiles(kAppFiles);
  git('add .');
  git('commit -m init');

  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);

  /** Insert a new top-level statement immediately after greet()'s closing brace. */
  await writeFiles({
    'src/app.js': kAppFiles['src/app.js'].replace(`};\n\nwindow.farewell`, `};\nwindow.EXTRA_FLAG = true;\n\nwindow.farewell`),
  });
  const run = await runInlineTest({}, { 'only-changed': true });
  expect(run.exitCode).toBe(0);
  expect(run.passed).toBe(2);
  expect(run.output).toContain('greet.spec.ts');
  expect(run.output).toContain('farewell.spec.ts');
});

test('does not skip affected tests when coverage is stale after lines shift in a new commit', async ({ runInlineTest, git, writeFiles }) => {
  await writeFiles(kAppFiles);
  git('add .');
  git('commit -m init');

  /** Record coverage when greet is on lines 3-6 and farewell is on lines 8-11. */
  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);

  /** Commit a change that shifts greet() down into lines 8-11 (where farewell used to be) without re-recording. */
  const shifted = `\n\n\n\n\n` + kAppFiles['src/app.js'];
  await writeFiles({ 'src/app.js': shifted });
  git('commit -a -m shift');

  /** Now edit greet() at its new line numbers: stale line numbers must not falsely exclude greet.spec.ts. */
  await writeFiles({
    'src/app.js': shifted.replace(`const msg = 'hello';`, `const msg = 'hello shifted';`),
  });
  const run = await runInlineTest({}, { 'only-changed': true });
  expect(run.exitCode).toBe(0);
  expect(run.output).toContain('greet.spec.ts');
});

test('invalidates prior coverage when a previously passing test fails during recording', async ({ runInlineTest, git, writeFiles }) => {
  await writeFiles({
    ...kAppFiles,
    'farewell.spec.ts': `
      import { test, expect } from './server-fixture';
      test('calls farewell', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        if (process.env.BREAK_FAREWELL === '1') {
          expect(1).toBe(2);
        }
        const out = await page.evaluate(() => (window as any).farewell());
        expect(out).toContain('goodbye');
      });
    `,
  });
  git('add .');
  git('commit -m init');

  /** Run 1: both pass and are recorded. */
  const firstRecord = await runInlineTest({}, { 'record-coverage': true });
  expect(firstRecord.exitCode).toBe(0);

  /** Run 2: farewell fails during recording, so its prior coverage must be invalidated. */
  const secondRecord = await runInlineTest({}, { 'record-coverage': true }, { BREAK_FAREWELL: '1' });
  expect(secondRecord.failed).toBe(1);

  /** Edit greet(): farewell must also run because its coverage was invalidated. */
  await writeFiles({
    'src/app.js': kAppFiles['src/app.js'].replace(`const msg = 'hello';`, `const msg = 'hello v2';`),
  });
  const run = await runInlineTest({}, { 'only-changed': true });
  expect(run.exitCode).toBe(0);
  expect(run.passed).toBe(2);
  expect(run.output).toContain('greet.spec.ts');
  expect(run.output).toContain('farewell.spec.ts');
});

test('selects innermost nested function when inner handler changes', async ({ runInlineTest, git, writeFiles }) => {
  const nestedApp = [
    `window.createApp = function createApp() {`,
    `  const prefix = 'app:';`,
    `  function save() {`,
    `    return prefix + 'saved';`,
    `  }`,
    `  function remove() {`,
    `    return prefix + 'removed';`,
    `  }`,
    `  return { save, remove };`,
    `};`,
    ``,
  ].join('\n');

  await writeFiles({
    '.gitignore': kAppFiles['.gitignore'],
    'server-fixture.ts': kAppFiles['server-fixture.ts'],
    'src/nested.js': nestedApp,
    'index.html': `<!doctype html><html><head><script src="/src/nested.js"></script></head><body>ok</body></html>`,
    'save.spec.ts': `
      import { test, expect } from './server-fixture';
      test('saves', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        expect(await page.evaluate(() => (window as any).createApp().save())).toBe('app:saved');
      });
    `,
    'remove.spec.ts': `
      import { test, expect } from './server-fixture';
      test('removes', async ({ page, appUrl }) => {
        await page.goto(appUrl);
        expect(await page.evaluate(() => (window as any).createApp().remove())).toBe('app:removed');
      });
    `,
  });
  git('add .');
  git('commit -m init');

  const recordRun = await runInlineTest({}, { 'record-coverage': true });
  expect(recordRun.exitCode).toBe(0);
  expect(recordRun.passed).toBe(2);

  /** Edit only inner save(): only save.spec.ts should run. */
  await writeFiles({
    'src/nested.js': nestedApp.replace(`'saved'`, `'saved-v2'`),
  });
  const innerRun = await runInlineTest({}, { 'only-changed': true });
  expect(innerRun.exitCode).toBe(1);
  expect(innerRun.failed).toBe(1);
  expect(innerRun.output).toContain('save.spec.ts');
  expect(innerRun.output).not.toContain('remove.spec.ts');

  /** Edit outer createApp() body outside inner functions: both should run. */
  await writeFiles({
    'src/nested.js': nestedApp.replace(`'app:'`, `'v2:'`),
  });
  const outerRun = await runInlineTest({}, { 'only-changed': true });
  expect(outerRun.exitCode).toBe(1);
  expect(outerRun.failed).toBe(2);
  expect(outerRun.output).toContain('save.spec.ts');
  expect(outerRun.output).toContain('remove.spec.ts');
});
