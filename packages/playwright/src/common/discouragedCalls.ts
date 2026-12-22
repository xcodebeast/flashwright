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
 * Flashwright: calls that make tests slow or flaky without failing them. A fixed wait, waiting for
 * the network to go quiet, and a timeout that is ignored all pass today and cost time or break
 * later. The worker notes where they are called; the terminal reporters list them after the run
 * (config.reportDiscouragedCalls turns that off).
 */

export type DiscouragedKind = 'waitForTimeout' | 'networkidle' | 'ignoredTimeout';

export type DiscouragedCall = {
  kind: DiscouragedKind;
  /** The method, such as `waitForTimeout` or `isVisible`. */
  method: string;
  file: string;
  line: number;
  column: number;
  count: number;
  /** For fixed waits: the time they asked for. */
  waitMs: number;
};

export type DiscouragedCallSite = DiscouragedCall & { tests: number };

const kNavigations = new Set(['Frame.goto', 'Frame.setContent', 'Page.reload', 'Page.goBack', 'Page.goForward']);

function classify(
  apiName: string,
  title: string | undefined,
  channel: { type: string; method: string; params?: Record<string, any> }
): { kind: DiscouragedKind; method: string; waitMs?: number } | undefined {
  const call = `${channel.type}.${channel.method}`;
  if (call === 'Frame.waitForTimeout') {
    return { kind: 'waitForTimeout', method: 'waitForTimeout', waitMs: Number(channel.params?.waitTimeout) || 0 };
  }
  if (kNavigations.has(call) && channel.params?.waitUntil === 'networkidle') {
    return { kind: 'networkidle', method: channel.method };
  }
  /** waitForLoadState runs in the client; its first message is the waiter's, its title has the state. */
  if (apiName.endsWith('.waitForLoadState') && title?.includes('"networkidle"')) {
    return { kind: 'networkidle', method: 'waitForLoadState' };
  }
  if ((call === 'Frame.isVisible' || call === 'Frame.isHidden') && channel.params?.timeout !== undefined) {
    return { kind: 'ignoredTimeout', method: channel.method };
  }
  return undefined;
}

/** --- In the worker. --- */

/** By test: lanes of one worker process run tests at the same time (see config.workersPerProcess). */
const noted = new Map<string, Map<string, DiscouragedCall>>();

export function noteDiscouragedCall(
  testId: string,
  apiName: string,
  title: string | undefined,
  frames: { file: string; line: number; column: number }[],
  channel: { type: string; method: string; params?: Record<string, any> }
) {
  const found = classify(apiName, title, channel);
  const frame = frames[0];
  if (!found || !frame) {
    return;
  }
  const key = `${found.kind}\0${found.method}\0${frame.file}:${frame.line}:${frame.column}`;
  const calls = noted.get(testId) ?? new Map<string, DiscouragedCall>();
  noted.set(testId, calls);
  const call = calls.get(key) ?? {
    kind: found.kind,
    method: found.method,
    file: frame.file,
    line: frame.line,
    column: frame.column,
    count: 0,
    waitMs: 0,
  };
  call.count++;
  call.waitMs += found.waitMs ?? 0;
  calls.set(key, call);
}

/** The calls of a test that has ended, its hooks included. */
export function takeDiscouragedCalls(testId: string): DiscouragedCall[] {
  const calls = [...(noted.get(testId)?.values() ?? [])];
  noted.delete(testId);
  return calls;
}

/** --- In the runner. --- */

const sites = new Map<string, DiscouragedCallSite>();
const testIdsBySite = new Map<string, Set<string>>();

export function clearDiscouragedCalls() {
  sites.clear();
  testIdsBySite.clear();
}

export function recordDiscouragedCalls(params: { testId: string; calls: DiscouragedCall[] }) {
  for (const call of params.calls) {
    const key = siteKey(call);
    const testIds = testIdsBySite.get(key) ?? new Set<string>();
    testIdsBySite.set(key, testIds);
    const isNew = !testIds.has(params.testId);
    testIds.add(params.testId);
    addDiscouragedCallSite({ ...call, tests: isNew ? 1 : 0 });
  }
}

/** Also takes the places that another shard found (see reporters/callSites.ts). */
export function addDiscouragedCallSite(site: DiscouragedCallSite) {
  const known = sites.get(siteKey(site));
  if (known) {
    known.count += site.count;
    known.waitMs += site.waitMs;
    known.tests += site.tests;
  } else {
    sites.set(siteKey(site), { ...site });
  }
}

const siteKey = (call: DiscouragedCall) => `${call.kind}\0${call.method}\0${call.file}:${call.line}:${call.column}`;

/** Fixed waits first, the longest first; then by file and line. */
export function discouragedCallSites(): DiscouragedCallSite[] {
  const order: DiscouragedKind[] = ['waitForTimeout', 'networkidle', 'ignoredTimeout'];
  return [...sites.values()].sort(
    (a, b) =>
      order.indexOf(a.kind) - order.indexOf(b.kind) || b.waitMs - a.waitMs || a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column
  );
}
