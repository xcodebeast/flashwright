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
 * Flashwright: gpu: 'auto' (see the runner's gpuRouting.ts). A worker whose browser renders on the
 * CPU measures how much CPU time each test's rendering took: the time of the browser's GPU process,
 * which runs SwiftShader's WebGL, compositing and rasterization, and the test's own time. The runner
 * moves the files whose tests spent the largest share of their time rendering to workers whose
 * browsers render on the GPU, unless they take screenshots.
 */

import { monotonicTime } from '@isomorphic/time';

import type { Browser } from 'playwright-core';

/** What the worker's TestInfoImpl tells about a finished test. */
type FinishedTest = { testId: string; status: string; _startTime: number; _isGpuWorker(): boolean };

/**
 * `last` is the GPU process's time when the previous test ended, `rendered` what that test took,
 * and `settled` its time once the frames that test left behind were drawn.
 */
let tracked:
  { serverBrowser: any; last: Promise<number | undefined>; rendered: Promise<number | null>; settled?: Promise<number | undefined> } | undefined;
/** A test after one that rendered at least this much waits for the GPU process to catch up. */
const kSettleAfterMs = 200;
const kSettleTimeout = 2000;
let comparedScreenshots = false;
const pending = new Set<Promise<void>>();

/** Called by the `browser` fixture for the browser this worker's tests use. */
export function trackGpuUsage(browser: Browser) {
  const serverBrowser = (browser as any)._connection.toImpl?.(browser);
  /** Flashwright Browser reports the time its pages spent drawing WebGL in place of a GPU process. */
  if (!serverBrowser?.gpuProcessCpuTime || !process.send) {
    return;
  }
  serverBrowser.setMeasuringGpu(true);
  tracked = { serverBrowser, last: sample(serverBrowser), rendered: Promise.resolve(0) };
}

function sample(serverBrowser: any): Promise<number | undefined> {
  return serverBrowser.gpuProcessCpuTime().catch(() => undefined);
}

export function noteScreenshotComparison() {
  comparedScreenshots = true;
}

function report(params: { testId: string; gpuMs: number | null; durationMs: number; screenshots: boolean }) {
  if (process.connected) {
    process.send!({ method: '__flashwright_gpu__', params });
  }
}

/**
 * Called once a test has finished, its hooks and fixtures included. The test after it does not
 * wait for the sample, which takes a fraction of a millisecond.
 */
export function didFinishTest(testInfo: FinishedTest) {
  const screenshots = comparedScreenshots;
  comparedScreenshots = false;
  const testId = testInfo.testId;
  const durationMs = Math.round(monotonicTime() - testInfo._startTime);
  /** A test on the GPU is not measured, but one that took a screenshot goes back to the CPU. */
  if (!tracked) {
    if (screenshots && testInfo._isGpuWorker()) {
      report({ testId, gpuMs: null, durationMs, screenshots });
    }
    return;
  }
  /** A test that failed may have rendered until its timeout: what it rendered is not counted. */
  const counted = testInfo.status === 'passed';
  /**
   * From when the test's recycled context was reset, or else from the end of the previous test.
   * While the previous test's pages are still closing, they may be rendering: the test's own
   * rendering is unknown, but whether it compared screenshots is not.
   */
  const baseline = tracked.serverBrowser.takeGpuBaseline();
  const previous = baseline === 'unknown' ? Promise.resolve(undefined) : (tracked.settled ?? baseline ?? tracked.last);
  tracked.settled = undefined;
  const current = sample(tracked.serverBrowser);
  tracked.last = current;
  const rendered = Promise.all([previous, current]).then(([before, after]) =>
    before === undefined || after === undefined ? null : Math.max(0, Math.round(after - before))
  );
  tracked.rendered = rendered;
  const reported = rendered.then(gpuMs => report({ testId, gpuMs: counted ? gpuMs : null, durationMs, screenshots }));
  pending.add(reported);
  void reported.finally(() => pending.delete(reported));
}

/**
 * Called by the `context` fixture once the test has its context, which closed the previous test's
 * pages. After a test that rendered, the GPU process may still be drawing what they left behind:
 * the test waits for it, and its rendering is counted from there.
 */
export async function settleGpuBeforeTest() {
  if (!tracked) {
    return;
  }
  const rendered = await tracked.rendered;
  if (rendered !== null && rendered < kSettleAfterMs) {
    return;
  }
  tracked.settled = tracked.serverBrowser.waitForIdleGpuProcess(kSettleTimeout);
  await tracked.settled;
}

/** Called by the `browser` fixture before the browser closes or goes to a warm session. */
export async function stopTrackingGpuUsage() {
  tracked?.serverBrowser.setMeasuringGpu(false);
  tracked = undefined;
  await Promise.all(pending);
}
