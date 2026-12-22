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
 * Flashwright: tests that passed but almost did not. An assertion, action or test that needed most
 * of its timeout fails on a slower machine, and an input that arrives while the page's scripts are
 * still loading is lost when the app isn't listening yet. The worker notes them; the terminal
 * reporters list them after the run (config.reportNearMisses turns that off).
 */

import { monotonicTime } from '@isomorphic/time';

export type NearMissKind = 'timeout' | 'loading';

export type NearMiss = {
  kind: NearMissKind;
  /** What to print, such as `toBeVisible()`, `click()` or `test`. */
  method: string;
  file: string;
  line: number;
  column: number;
  count: number;
  /** Of the call that came closest to its timeout. */
  usedMs?: number;
  timeoutMs?: number;
};

export type NearMissSite = NearMiss & { tests: number };

type CodeLocation = { file: string; line: number; column: number };

/** The part of a timeout after which passing was a close call. */
const kNearRatio = 0.8;
/** Shorter ones are usually chosen to give up quickly. */
const kMinTimeoutMs = 1000;

const siteKey = (miss: NearMiss) => `${miss.kind}\0${miss.method}\0${miss.file}:${miss.line}:${miss.column}`;

function closeness(miss: NearMiss) {
  return miss.timeoutMs ? (miss.usedMs ?? 0) / miss.timeoutMs : 0;
}

/** Adds `miss` to what is known of its place in the code. */
function merge<T extends NearMiss>(known: T, miss: NearMiss) {
  known.count += miss.count;
  if (closeness(miss) > closeness(known)) {
    known.usedMs = miss.usedMs;
    known.timeoutMs = miss.timeoutMs;
  }
}

/** --- In the worker. --- */

/** By test: lanes of one worker process run tests at the same time (see config.workersPerProcess). */
const noted = new Map<string, Map<string, NearMiss>>();
const startedCalls = new WeakMap<object, { method: string; start: number }>();

function note(testId: string, miss: Omit<NearMiss, 'count'>) {
  const misses = noted.get(testId) ?? new Map<string, NearMiss>();
  noted.set(testId, misses);
  const entry = { ...miss, count: 1 };
  const known = misses.get(siteKey(entry));
  if (known) {
    merge(known, entry);
  } else {
    misses.set(siteKey(entry), entry);
  }
}

/** Notes something that passed after `usedMs`, if that was close to its timeout. */
export function notePassed(testId: string, method: string, location: CodeLocation | undefined, usedMs: number, timeoutMs: number | undefined) {
  if (location && timeoutMs && timeoutMs >= kMinTimeoutMs && usedMs >= timeoutMs * kNearRatio) {
    const { file, line, column } = location;
    note(testId, { kind: 'timeout', method, file, line, column, usedMs: Math.round(usedMs), timeoutMs });
  }
}

type ApiCall = { apiName: string; frames: CodeLocation[]; timeout?: number; inputWhileLoading?: boolean; error?: Error };

export function apiCallStarted(call: ApiCall, expectTitle: string | undefined) {
  /** `locator.click` is `click()`. */
  const method = expectTitle ? expectMethod(expectTitle) : `${call.apiName.split('.').pop()}()`;
  startedCalls.set(call, { method, start: monotonicTime() });
}

export function apiCallEnded(testId: string, call: ApiCall) {
  const started = startedCalls.get(call);
  const location = call.frames[0];
  if (!started || !location || call.error) {
    return;
  }
  notePassed(testId, started.method, location, monotonicTime() - started.start, call.timeout);
  if (call.inputWhileLoading) {
    const { file, line, column } = location;
    note(testId, { kind: 'loading', method: started.method, file, line, column });
  }
}

/** `Expect "soft not toBeVisible"` is `not.toBeVisible()`; a custom message stays as it is. */
export function expectMethod(title: string): string {
  const matcher = /^Expect "(?:poll )?(?:soft )?(not )?(\w+)/.exec(title);
  return matcher ? `${matcher[1] ? 'not.' : ''}${matcher[2]}()` : JSON.stringify(title);
}

/** The near misses of a test that has ended; one that failed has a problem of its own. */
export function takeNearMisses(testId: string, passed: boolean): NearMiss[] {
  const misses = passed ? [...(noted.get(testId)?.values() ?? [])] : [];
  noted.delete(testId);
  return misses;
}

/** --- In the runner. --- */

const sites = new Map<string, NearMissSite>();
const testIdsBySite = new Map<string, Set<string>>();

export function clearNearMisses() {
  sites.clear();
  testIdsBySite.clear();
}

export function recordNearMisses(params: { testId: string; misses: NearMiss[] }) {
  for (const miss of params.misses) {
    const testIds = testIdsBySite.get(siteKey(miss)) ?? new Set<string>();
    testIdsBySite.set(siteKey(miss), testIds);
    const isNew = !testIds.has(params.testId);
    testIds.add(params.testId);
    addNearMissSite({ ...miss, tests: isNew ? 1 : 0 });
  }
}

/** Also takes the places that another shard found (see reporters/callSites.ts). */
export function addNearMissSite(site: NearMissSite) {
  const known = sites.get(siteKey(site));
  if (known) {
    merge(known, site);
    known.tests += site.tests;
  } else {
    sites.set(siteKey(site), { ...site });
  }
}

/** Timeouts first, the closest call first; then by file and line. */
export function nearMissSites(): NearMissSite[] {
  const order: NearMissKind[] = ['timeout', 'loading'];
  return [...sites.values()].sort(
    (a, b) =>
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      closeness(b) - closeness(a) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.column - b.column
  );
}
