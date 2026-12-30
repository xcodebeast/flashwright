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
 * Flashwright: the gpu option renders headless Chromium's pages on the machine's GPU. Whether this
 * machine has one decides what the tests can expect: a probe tells, and keeps its verdict in the
 * temporary folder.
 */

import fs from 'fs';
import path from 'path';

import { test, expect } from './playwright-test-fixtures';

/**
 * The probe's verdict and the measurements of gpu: 'auto' are kept in the temporary folder: each
 * test starts without them.
 */
function freshTmpdir() {
  const tmpdir = test.info().outputPath('tmp');
  fs.mkdirSync(tmpdir, { recursive: true });
  return tmpdir;
}

function probedHardware(tmpdir: string): boolean {
  const verdicts = Object.values(JSON.parse(fs.readFileSync(path.join(tmpdir, 'flashwright-gpu.json'), 'utf8'))) as { hardware: boolean }[];
  return verdicts.some(verdict => verdict.hardware);
}

/**
 * A page whose WebGL animation keeps the renderer busy, and a test that logs the worker process
 * and WebGL's renderer.
 */
const graphicsPage = `<canvas width="800" height="600"></canvas><script>
  const gl = document.querySelector('canvas').getContext('webgl');
  const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }'));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, 'precision highp float; uniform float t; void main() { vec2 z = gl_FragCoord.xy / 300. - vec2(2., 1.); vec2 c = z; float k = 0.; for (int i = 0; i < 150; i++) { z = vec2(z.x * z.x - z.y * z.y, 2. * z.x * z.y) + c * sin(t); if (dot(z, z) < 4.) k += 1.; } gl_FragColor = vec4(k / 150., k / 75., k / 30., 1.); }'));
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const time = gl.getUniformLocation(program, 't');
  window.drawn = 0;
  (function draw() { gl.uniform1f(time, window.drawn / 60); gl.drawArrays(gl.TRIANGLES, 0, 3); window.drawn++; requestAnimationFrame(draw); })();
</script>`;

const logRenderer = `
  import fs from 'fs';
  export async function logRenderer(page, name) {
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    });
    fs.appendFileSync(process.env.LOG_FILE, JSON.stringify({ name, pid: process.pid, renderer }) + '\\n');
  }
`;

function readLog(file: string): { name: string; pid: number; renderer: string }[] {
  return fs
    .readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
}

/** The names of the WebGL renderers of Chromium and Flashwright Browser. */
const rendersOnCpu = (renderer: string) => /SwiftShader|software rasterizer/.test(renderer);

test('should render on the GPU with gpu: on, and on the CPU where there is none', async ({ runInlineTest }) => {
  const tmpdir = freshTmpdir();
  const logFile = test.info().outputPath('log.jsonl');
  const result = await runInlineTest(
    {
      'playwright.config.ts': `export default { workers: 1, use: { gpu: 'on' } };`,
      'log.ts': logRenderer,
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('draws', async ({ page }) => {
        await page.setContent(${JSON.stringify(graphicsPage)});
        await page.waitForFunction(() => window.drawn >= 3);
        expect((await page.screenshot()).length).toBeGreaterThan(0);
        await logRenderer(page, 'draws');
      });
    `,
    },
    {},
    { TMPDIR: tmpdir, LOG_FILE: logFile }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(1);
  const [{ renderer }] = readLog(logFile);
  /** Flashwright: on a machine without a GPU device Chromium skips the probe entirely. */
  expect(rendersOnCpu(renderer)).toBe(!hasHardwareGpu(tmpdir));
});

test('should play a video with gpu: on, and support the same codecs as on the CPU', async ({ runInlineTest, server }) => {
  const logFile = test.info().outputPath('log.jsonl');
  const result = await runInlineTest(
    {
      'playwright.config.ts': `export default { workers: 1, projects: [{ name: 'off', use: { gpu: 'off' } }, { name: 'on', use: { gpu: 'on' } }] };`,
      'a.spec.ts': `
      import fs from 'fs';
      import { test, expect } from '@playwright/test';
      test('plays', async ({ page }) => {
        await page.goto(${JSON.stringify(server.EMPTY_PAGE)});
        const played = await page.evaluate(async src => {
          const gl = document.createElement('canvas').getContext('webgl');
          const video = document.createElement('video');
          video.muted = true;
          video.src = src;
          document.body.append(video);
          const outcome = await new Promise(resolve => {
            video.onended = () => resolve('ended');
            video.onerror = () => resolve(video.error.message);
            video.play().catch(() => {});
          });
          return { outcome, contextLost: gl.isContextLost() };
        }, ${JSON.stringify(server.PREFIX + '/video-720p.mp4')});
        expect(played).toEqual({ outcome: 'ended', contextLost: false });
        const codecs = await page.evaluate(() => ['avc1.640028', 'hvc1.1.6.L93.B0', 'av01.0.04M.08'].map(codec => MediaSource.isTypeSupported('video/mp4; codecs="' + codec + '"')));
        fs.appendFileSync(process.env.LOG_FILE, JSON.stringify(codecs) + '\\n');
      });
    `,
    },
    {},
    /** Flashwright Browser plays no video. */
    { FLASHWRIGHT_BROWSER: 'chromium', TMPDIR: freshTmpdir(), LOG_FILE: logFile }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(2);
  const [off, on] = fs.readFileSync(logFile, 'utf8').trim().split('\n');
  expect(on).toBe(off);
});

test('should render on the CPU with gpu: off', async ({ runInlineTest }) => {
  const tmpdir = freshTmpdir();
  const logFile = test.info().outputPath('log.jsonl');
  const result = await runInlineTest(
    {
      'playwright.config.ts': `export default { workers: 1 };`,
      'log.ts': logRenderer,
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('draws', async ({ page }) => {
        await logRenderer(page, 'draws');
      });
    `,
    },
    {},
    { TMPDIR: tmpdir, LOG_FILE: logFile }
  );
  expect(result.passed).toBe(1);
  expect(rendersOnCpu(readLog(logFile)[0].renderer)).toBe(true);
  expect(fs.existsSync(path.join(tmpdir, 'flashwright-gpu.json'))).toBe(false);
});

/** Flashwright: exercise measurement even on CPU-only hosts, where the default is off. */
const autoEnv = { FLASHWRIGHT_GPU: 'auto', CI: undefined };

test('should move the files that render the most to GPU workers with gpu: auto', async ({ runInlineTest }) => {
  test.slow();
  const tmpdir = freshTmpdir();
  const files = {
    'playwright.config.ts': `export default { workers: 1 };`,
    'log.ts': logRenderer,
    'graphics.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('chart', async ({ page }) => {
        await page.setContent(${JSON.stringify(graphicsPage)});
        await page.waitForTimeout(1500);
        await logRenderer(page, 'chart');
      });
    `,
    'compared.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('compared', async ({ page }) => {
        await page.setContent(${JSON.stringify(graphicsPage)});
        await page.waitForTimeout(1500);
        await page.evaluate(() => document.querySelector('canvas').remove());
        await expect(page).toHaveScreenshot('blank.png');
        await logRenderer(page, 'compared');
      });
    `,
    'captured.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('captured', async ({ page }) => {
        await page.setContent(${JSON.stringify(graphicsPage)});
        await page.waitForTimeout(1500);
        await page.locator('canvas').screenshot();
        await logRenderer(page, 'captured');
      });
    `,
    'form.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('form', async ({ page }) => {
        await page.setContent('<button onclick="this.textContent = 1">0</button>');
        await page.click('button');
        await expect(page.locator('button')).toHaveText('1');
        await logRenderer(page, 'form');
      });
    `,
  };

  /** The first run renders everything on the CPU, and measures. */
  const firstLog = test.info().outputPath('first.jsonl');
  const first = await runInlineTest(files, { 'workers': 1, 'update-snapshots': 'all' }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: firstLog });
  expect(first.passed).toBe(4);
  expect(readLog(firstLog).every(entry => rendersOnCpu(entry.renderer))).toBe(true);

  /**
   * The next run moves the file that rendered the most to a worker of its own, unless the machine
   * has no GPU. The files that take screenshots stay on the CPU, in the worker of the form.
   */
  const secondLog = test.info().outputPath('second.jsonl');
  const second = await runInlineTest(files, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: secondLog });
  expect(second.passed).toBe(4);
  const byName = Object.fromEntries(readLog(secondLog).map(entry => [entry.name, entry]));
  expect(rendersOnCpu(byName.form.renderer)).toBe(true);
  expect(rendersOnCpu(byName.compared.renderer)).toBe(true);
  expect(rendersOnCpu(byName.captured.renderer)).toBe(true);
  expect(byName.captured.pid).toBe(byName.form.pid);
  if (fs.existsSync(path.join(tmpdir, 'flashwright-gpu.json')) && probedHardware(tmpdir)) {
    expect(rendersOnCpu(byName.chart.renderer)).toBe(false);
    expect(byName.chart.pid).not.toBe(byName.form.pid);
  } else {
    expect(rendersOnCpu(byName.chart.renderer)).toBe(true);
  }
});

function readUsage(tmpdir: string): Record<string, { gpuMs: number; durationMs?: number; screenshots: boolean }> {
  const dir = path.join(tmpdir, 'flashwright-gpu-usage');
  const [name] = fs.readdirSync(dir);
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
}

function writeUsage(tmpdir: string, usage: object) {
  const dir = path.join(tmpdir, 'flashwright-gpu-usage');
  const [name] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, name), JSON.stringify(usage));
}

function hasHardwareGpu(tmpdir: string) {
  return fs.existsSync(path.join(tmpdir, 'flashwright-gpu.json')) && probedHardware(tmpdir);
}

const chartSpec = (extra = '') => `
  import { test, expect } from '@playwright/test';
  import { logRenderer } from './log';
  test('chart', async ({ page }) => {
    await page.setContent(${JSON.stringify(graphicsPage)});
    await page.waitForTimeout(1500);
    ${extra}
    await logRenderer(page, 'chart');
  });
`;

test('should keep a file on the CPU when rendering took a small share of its time', async ({ runInlineTest }) => {
  test.slow();
  const tmpdir = freshTmpdir();
  const files = { 'playwright.config.ts': `export default { workers: 1 };`, 'log.ts': logRenderer, 'graphics.spec.ts': chartSpec() };
  const first = await runInlineTest(files, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: test.info().outputPath('first.jsonl') });
  expect(first.passed).toBe(1);
  /** As if the test had waited on its application four times as long as it rendered, like a game. */
  const usage = readUsage(tmpdir);
  const [entry] = Object.values(usage);
  expect(entry.gpuMs).toBeGreaterThan(1000);
  expect(entry.durationMs).toBeGreaterThan(1500);
  for (const entry of Object.values(usage)) {
    entry.durationMs = entry.gpuMs * 4;
  }
  writeUsage(tmpdir, usage);
  const secondLog = test.info().outputPath('second.jsonl');
  const second = await runInlineTest(files, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: secondLog });
  expect(second.passed).toBe(1);
  expect(rendersOnCpu(readLog(secondLog)[0].renderer)).toBe(true);
});

test('should not count what a failed test rendered', async ({ runInlineTest }) => {
  test.slow();
  const tmpdir = freshTmpdir();
  const files = {
    'playwright.config.ts': `export default { workers: 1 };`,
    'log.ts': logRenderer,
    'graphics.spec.ts': chartSpec(`if (process.env.FAIL) throw new Error('failed');`),
  };
  const first = await runInlineTest(
    files,
    { workers: 1 },
    { ...autoEnv, TMPDIR: tmpdir, FAIL: '1', LOG_FILE: test.info().outputPath('first.jsonl') }
  );
  expect(first.failed).toBe(1);
  expect(Object.values(readUsage(tmpdir)).map(entry => entry.gpuMs)).toEqual([0]);
  const secondLog = test.info().outputPath('second.jsonl');
  const second = await runInlineTest(files, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: secondLog });
  expect(second.passed).toBe(1);
  expect(rendersOnCpu(readLog(secondLog)[0].renderer)).toBe(true);
});

test('should move a file back to the CPU once it takes a screenshot on the GPU', async ({ runInlineTest }) => {
  test.slow();
  const tmpdir = freshTmpdir();
  const files = { 'playwright.config.ts': `export default { workers: 1 };`, 'log.ts': logRenderer, 'graphics.spec.ts': chartSpec() };
  await runInlineTest(files, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: test.info().outputPath('first.jsonl') });
  const withScreenshot = { ...files, 'graphics.spec.ts': chartSpec(`await page.screenshot();`) };
  const secondLog = test.info().outputPath('second.jsonl');
  const second = await runInlineTest(withScreenshot, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: secondLog });
  expect(second.passed).toBe(1);
  test.skip(!hasHardwareGpu(tmpdir), 'This machine has no GPU');
  expect(rendersOnCpu(readLog(secondLog)[0].renderer)).toBe(false);
  const thirdLog = test.info().outputPath('third.jsonl');
  const third = await runInlineTest(withScreenshot, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: thirdLog });
  expect(third.passed).toBe(1);
  expect(rendersOnCpu(readLog(thirdLog)[0].renderer)).toBe(true);
});

test('should start each worker with the browser of its kind ahead of time', async ({ runInlineTest }) => {
  test.slow();
  const tmpdir = freshTmpdir();
  /** Logs whether the test's browser is the one its worker launched ahead of time. */
  const adoption = (name: string, body: string) => `
    import { test as base, expect } from '@playwright/test';
    import fs from 'fs';
    const test = base.extend<{}, { startedAhead: any }>({
      startedAhead: [async ({}, use) => use((globalThis as any)[Symbol.for('flashwright.speculativeBrowser')]), { scope: 'worker', auto: true }],
    });
    test('${name}', async ({ browser, page, startedAhead }) => {
      ${body}
      fs.appendFileSync(process.env.LOG_FILE, JSON.stringify({ name: '${name}', adopted: browser === await startedAhead }) + '\\n');
    });
  `;
  const files = {
    'playwright.config.ts': `export default { workers: 2 };`,
    'graphics.spec.ts': adoption('chart', `await page.setContent(${JSON.stringify(graphicsPage)}); await page.waitForTimeout(1500);`),
    'form.spec.ts': adoption('form', `await page.setContent('<button>0</button>'); await page.click('button');`),
  };
  /** Measures, then moves the chart to a GPU worker, then starts both kinds of browsers ahead of time. */
  for (const run of ['first', 'second']) {
    expect(
      (await runInlineTest(files, { workers: 2 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: test.info().outputPath(`${run}.jsonl`) })).passed
    ).toBe(2);
  }
  test.skip(!hasHardwareGpu(tmpdir), 'This machine has no GPU');
  const thirdLog = test.info().outputPath('third.jsonl');
  expect((await runInlineTest(files, { workers: 2 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: thirdLog })).passed).toBe(2);
  const lines = fs
    .readFileSync(thirdLog, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  expect(lines.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: 'chart', adopted: true },
    { name: 'form', adopted: true },
  ]);
});

test('should render on the CPU on CI by default', async ({ runInlineTest }) => {
  test.slow();
  const tmpdir = freshTmpdir();
  const files = {
    'playwright.config.ts': `export default { workers: 1 };`,
    'log.ts': logRenderer,
    'graphics.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('chart', async ({ page }) => {
        await page.setContent(${JSON.stringify(graphicsPage)});
        await page.waitForTimeout(1500);
        await logRenderer(page, 'chart');
      });
    `,
  };
  for (const run of ['first', 'second']) {
    const log = test.info().outputPath(`${run}.jsonl`);
    const result = await runInlineTest(files, { workers: 1 }, { FLASHWRIGHT_GPU: undefined, CI: '1', TMPDIR: tmpdir, LOG_FILE: log });
    expect(result.passed).toBe(1);
    expect(rendersOnCpu(readLog(log)[0].renderer)).toBe(true);
  }
  expect(fs.existsSync(path.join(tmpdir, 'flashwright-gpu-usage'))).toBe(false);
});
