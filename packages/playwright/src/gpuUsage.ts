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

// Flashwright: gpu: 'auto' (see the runner's gpuRouting.ts). A worker whose browser renders on the
// CPU measures how much CPU time each test's rendering took: the time of the browser's GPU process,
// which runs SwiftShader's WebGL, compositing and rasterization. The runner moves the files whose
// tests took the most to workers whose browsers render on the GPU, unless they take screenshots.

import type { Browser } from 'playwright-core';

// `last` is the GPU process's time when the previous test ended, `rendered` what that test took,
// and `settled` its time once the frames that test left behind were drawn.
let tracked: { serverBrowser: any, last: Promise<number | undefined>, rendered: Promise<number | null>, settled?: Promise<number | undefined> } | undefined;
// A test after one that rendered at least this much waits for the GPU process to catch up.
const kSettleAfterMs = 200;
const kSettleTimeout = 2000;
let comparedScreenshots = false;
const pending = new Set<Promise<void>>();

// Called by the `browser` fixture for the browser this worker's tests use.
export function trackGpuUsage(browser: Browser) {
  const serverBrowser = (browser as any)._connection.toImpl?.(browser);
  if (!serverBrowser?.gpuProcessCpuTime || !process.send)
    return;
  serverBrowser.setMeasuringGpu(true);
  tracked = { serverBrowser, last: sample(serverBrowser), rendered: Promise.resolve(0) };
}

function sample(serverBrowser: any): Promise<number | undefined> {
  return serverBrowser.gpuProcessCpuTime().catch(() => undefined);
}

export function noteScreenshotComparison() {
  comparedScreenshots = true;
}

// Called once a test has finished, its hooks and fixtures included. The test after it does not
// wait for the sample, which takes a fraction of a millisecond.
export function didFinishTest(testId: string) {
  const screenshots = comparedScreenshots;
  comparedScreenshots = false;
  if (!tracked)
    return;
  // From when the test's recycled context was reset, or else from the end of the previous test.
  // While the previous test's pages are still closing, they may be rendering: the test's own
  // rendering is unknown, but whether it compared screenshots is not.
  const baseline = tracked.serverBrowser.takeGpuBaseline();
  const previous = baseline === 'unknown' ? Promise.resolve(undefined) : tracked.settled ?? baseline ?? tracked.last;
  tracked.settled = undefined;
  const current = sample(tracked.serverBrowser);
  tracked.last = current;
  const rendered = Promise.all([previous, current]).then(([before, after]) => before === undefined || after === undefined ? null : Math.max(0, Math.round(after - before)));
  tracked.rendered = rendered;
  const report = rendered.then(gpuMs => {
    if (process.connected)
      process.send!({ method: '__flashwright_gpu__', params: { testId, gpuMs, screenshots } });
  });
  pending.add(report);
  void report.finally(() => pending.delete(report));
}

// Called by the `context` fixture once the test has its context, which closed the previous test's
// pages. After a test that rendered, the GPU process may still be drawing what they left behind:
// the test waits for it, and its rendering is counted from there.
export async function settleGpuBeforeTest() {
  if (!tracked)
    return;
  const rendered = await tracked.rendered;
  if (rendered !== null && rendered < kSettleAfterMs)
    return;
  tracked.settled = tracked.serverBrowser.waitForIdleGpuProcess(kSettleTimeout);
  await tracked.settled;
}

// Called by the `browser` fixture before the browser closes or goes to a warm session.
export async function stopTrackingGpuUsage() {
  tracked?.serverBrowser.setMeasuringGpu(false);
  tracked = undefined;
  await Promise.all(pending);
}
