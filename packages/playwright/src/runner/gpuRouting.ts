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
 * Flashwright: gpu: 'auto'. A GPU renders WebGL, canvas animations and CSS filters many times
 * faster than SwiftShader on the CPU, and leaves the CPU to the other workers. But its browser takes
 * longer to start, and pages without such content gain nothing. So in this mode, tests start on
 * browsers that render on the CPU, which measure how much CPU time each test spent rendering (see
 * the worker's gpuUsage.ts). In the next runs of the same config, the files whose tests spent much
 * of their time rendering run in workers of their own, whose browsers render on the GPU. A suite
 * that waits on its application while it draws a little, such as a game, gains nothing from it.
 * Files that take screenshots stay on the CPU: a GPU draws text and effects a few levels of color
 * differently. A file stays on the GPU once moved there, as its tests are not measured on the GPU,
 * unless one of them takes a screenshot. Failed tests are not measured: one that times out may
 * render until its timeout.
 */

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { defaultGpuMode, knownWithoutHardwareGpu } from '@utils/gpu';

import { isChromiumWorkerHash, kChromiumHashSuffix, runsFlashwrightBrowser } from './browserRouting';

import type { FullProjectInternal } from '../common/config';
import type * as test from '../common/test';

const usageDir = path.join(os.tmpdir(), 'flashwright-gpu-usage');
const maxEntries = 20000;
const maxFiles = 200;
/**
 * What a file's tests must have spent rendering on the CPU to get a GPU worker: several times what
 * the GPU worker's browser takes longer to start, and above what a test can be charged for frames
 * that the previous test's pages left behind on a busy machine (up to 0.6 s).
 */
const kFileThresholdMs = 1000;
/**
 * The share of its tests' time that a file must have spent rendering: half a CPU core while they
 * ran. WebGL on SwiftShader keeps several cores busy; pages without animations take a few percent,
 * and a 2D canvas game about 15%.
 */
const kFileRenderingShare = 0.5;
const kGpuHashSuffix = '-gpu';

/** Entries saved before durationMs was measured have none, and do not count. */
type Usage = { gpuMs: number; durationMs?: number; screenshots: boolean };

/**
 * A null gpuMs is a test whose rendering is not known, because it could not be told apart from
 * the previous test's, the test failed, or it ran on the GPU: it keeps what it measured before.
 */
const measured = new Map<string, { gpuMs: number | null; durationMs: number; screenshots: boolean }>();

/** Called for every test that a worker measured. */
export function recordGpuUsage(params: { testId: string; gpuMs: number | null; durationMs: number; screenshots: boolean }) {
  measured.set(params.testId, { gpuMs: params.gpuMs, durationMs: params.durationMs, screenshots: params.screenshots });
}

export function isGpuWorkerHash(workerHash: string) {
  return workerHash.endsWith(kGpuHashSuffix);
}

function usageFile(configFile: string | undefined) {
  const key = crypto
    .createHash('sha1')
    .update(configFile ?? process.cwd())
    .digest('hex')
    .slice(0, 16);
  return path.join(usageDir, `${key}.json`);
}

export function loadGpuUsage(configFile: string | undefined): Map<string, Usage> {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(usageFile(configFile), 'utf8'))));
  } catch {
    return new Map();
  }
}

export function saveGpuUsage(configFile: string | undefined, previous: Map<string, Usage>) {
  if (!measured.size) {
    return;
  }
  const usage = new Map(previous);
  for (const [testId, entry] of measured) {
    const before = usage.get(testId);
    const known = entry.gpuMs === null ? before : { gpuMs: entry.gpuMs, durationMs: entry.durationMs };
    /** Most recent first, so the oldest entries are the ones dropped. */
    usage.delete(testId);
    usage.set(testId, { gpuMs: known?.gpuMs ?? 0, durationMs: known?.durationMs, screenshots: entry.screenshots });
  }
  measured.clear();
  try {
    fs.mkdirSync(usageDir, { recursive: true });
    const file = usageFile(configFile);
    const temporary = `${file}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries([...usage].slice(-maxEntries))));
    fs.renameSync(temporary, file);
    const names = fs.readdirSync(usageDir);
    if (names.length > maxFiles) {
      const files = names
        .map(name => path.join(usageDir, name))
        .map(file => ({ file, mtime: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 }));
      files.sort((a, b) => b.mtime - a.mtime);
      for (const { file } of files.slice(maxFiles)) {
        fs.rmSync(file, { force: true });
      }
    }
  } catch {}
}

function usesGpuAuto(project: FullProjectInternal) {
  const use = project.project.use as any;
  const mode = use.gpu ?? defaultGpuMode();
  const browserName = use.browserName ?? use.defaultBrowserType ?? 'chromium';
  return mode === 'auto' && browserName === 'chromium' && !use.connectOptions;
}

/**
 * Called before the project's tests are grouped: the tests of a file that rendered heavily on the
 * CPU last time get a worker hash of their own, so they run in GPU workers.
 */
export function routeTestsToGpuWorkers(project: FullProjectInternal, projectSuite: test.Suite, usage: Map<string, Usage>) {
  if (!usage.size || !usesGpuAuto(project)) {
    return;
  }
  /** Without a GPU, Chromium still draws WebGL faster than Flashwright Browser does. */
  const withoutGpu = knownWithoutHardwareGpu();
  if (withoutGpu && !runsFlashwrightBrowser(project)) {
    return;
  }
  const testsByFile = new Map<string, test.TestCase[]>();
  for (const test of projectSuite.allTests()) {
    const tests = testsByFile.get(test.location.file) ?? [];
    tests.push(test);
    testsByFile.set(test.location.file, tests);
  }
  for (const tests of testsByFile.values()) {
    const known = tests.map(test => usage.get(test.id)).filter(entry => !!entry);
    if (known.some(entry => entry.screenshots)) {
      continue;
    }
    const timed = known.filter(entry => entry.durationMs !== undefined);
    const renderedMs = timed.reduce((sum, entry) => sum + entry.gpuMs, 0);
    const durationMs = timed.reduce((sum, entry) => sum + entry.durationMs!, 0);
    if (renderedMs < kFileThresholdMs || renderedMs < kFileRenderingShare * durationMs) {
      continue;
    }
    for (const test of tests) {
      if (!isGpuWorkerHash(test._workerHash) && !(withoutGpu && isChromiumWorkerHash(test._workerHash))) {
        test._workerHash += withoutGpu ? kChromiumHashSuffix : kGpuHashSuffix;
      }
    }
  }
}
