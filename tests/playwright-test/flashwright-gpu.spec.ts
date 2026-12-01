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

// Flashwright: the gpu option renders headless Chromium's pages on the machine's GPU. Whether this
// machine has one decides what the tests can expect: a probe tells, and keeps its verdict in the
// temporary folder.

import fs from 'fs';
import path from 'path';

import { test, expect } from './playwright-test-fixtures';

// The probe's verdict and the measurements of gpu: 'auto' are kept in the temporary folder: each
// test starts without them.
function freshTmpdir() {
  const tmpdir = test.info().outputPath('tmp');
  fs.mkdirSync(tmpdir, { recursive: true });
  return tmpdir;
}

function probedHardware(tmpdir: string): boolean {
  const verdicts = Object.values(JSON.parse(fs.readFileSync(path.join(tmpdir, 'flashwright-gpu.json'), 'utf8'))) as { hardware: boolean }[];
  return verdicts.some(verdict => verdict.hardware);
}

// A page whose WebGL animation keeps the renderer busy, and a test that logs the worker process
// and WebGL's renderer.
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

function readLog(file: string): { name: string, pid: number, renderer: string }[] {
  return fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

const isSwiftShader = (renderer: string) => /SwiftShader/.test(renderer);

test('should render on the GPU with gpu: on, and on the CPU where there is none', async ({ runInlineTest }) => {
  const tmpdir = freshTmpdir();
  const logFile = test.info().outputPath('log.jsonl');
  const result = await runInlineTest({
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
  }, {}, { TMPDIR: tmpdir, LOG_FILE: logFile });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(1);
  const [{ renderer }] = readLog(logFile);
  expect(isSwiftShader(renderer)).toBe(!probedHardware(tmpdir));
});

test('should render on the CPU with gpu: off', async ({ runInlineTest }) => {
  const tmpdir = freshTmpdir();
  const logFile = test.info().outputPath('log.jsonl');
  const result = await runInlineTest({
    'playwright.config.ts': `export default { workers: 1 };`,
    'log.ts': logRenderer,
    'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      import { logRenderer } from './log';
      test('draws', async ({ page }) => {
        await logRenderer(page, 'draws');
      });
    `,
  }, {}, { TMPDIR: tmpdir, LOG_FILE: logFile });
  expect(result.passed).toBe(1);
  expect(isSwiftShader(readLog(logFile)[0].renderer)).toBe(true);
  expect(fs.existsSync(path.join(tmpdir, 'flashwright-gpu.json'))).toBe(false);
});

// gpu: 'auto' is the default outside CI.
const autoEnv = { FLASHWRIGHT_GPU: undefined, CI: undefined };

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

  // The first run renders everything on the CPU, and measures.
  const firstLog = test.info().outputPath('first.jsonl');
  const first = await runInlineTest(files, { 'workers': 1, 'update-snapshots': 'all' }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: firstLog });
  expect(first.passed).toBe(4);
  expect(readLog(firstLog).every(entry => isSwiftShader(entry.renderer))).toBe(true);

  // The next run moves the file that rendered the most to a worker of its own, unless the machine
  // has no GPU. The files that take screenshots stay on the CPU, in the worker of the form.
  const secondLog = test.info().outputPath('second.jsonl');
  const second = await runInlineTest(files, { workers: 1 }, { ...autoEnv, TMPDIR: tmpdir, LOG_FILE: secondLog });
  expect(second.passed).toBe(4);
  const byName = Object.fromEntries(readLog(secondLog).map(entry => [entry.name, entry]));
  expect(isSwiftShader(byName.form.renderer)).toBe(true);
  expect(isSwiftShader(byName.compared.renderer)).toBe(true);
  expect(byName.compared.pid).toBe(byName.form.pid);
  expect(isSwiftShader(byName.captured.renderer)).toBe(true);
  expect(byName.captured.pid).toBe(byName.form.pid);
  if (fs.existsSync(path.join(tmpdir, 'flashwright-gpu.json')) && probedHardware(tmpdir)) {
    expect(isSwiftShader(byName.chart.renderer)).toBe(false);
    expect(byName.chart.pid).not.toBe(byName.form.pid);
  } else {
    expect(isSwiftShader(byName.chart.renderer)).toBe(true);
  }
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
    expect(isSwiftShader(readLog(log)[0].renderer)).toBe(true);
  }
  expect(fs.existsSync(path.join(tmpdir, 'flashwright-gpu-usage'))).toBe(false);
});
