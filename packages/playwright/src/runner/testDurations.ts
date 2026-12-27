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
 * Flashwright: with several workers, a run ends when its busiest worker does. Starting the longest
 * test groups first, by how long their tests took in the previous run of the same config, keeps a
 * long group from starting last and running alone at the end. testOrder: 'file' turns it off for
 * suites whose tests depend on what ran before them in the same worker.
 */

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import type { TestGroup } from './testGroups';
import type * as test from '../common/test';

const durationsDir = path.join(os.tmpdir(), 'flashwright-test-durations');
const maxEntries = 20000;
const maxFiles = 200;

function durationsFile(configFile: string | undefined) {
  const key = crypto
    .createHash('sha1')
    .update(configFile ?? process.cwd())
    .digest('hex')
    .slice(0, 16);
  return path.join(durationsDir, `${key}.json`);
}

export function loadTestDurations(configFile: string | undefined, failures: Map<string, number>) {
  const durations = new Map<string, number>();
  try {
    const entries = JSON.parse(fs.readFileSync(durationsFile(configFile), 'utf8'));
    for (const [id, value] of Object.entries(entries)) {
      const duration = Array.isArray(value) ? value[0] : value;
      if (typeof duration === 'number' && duration >= 0) {
        durations.set(id, duration);
        if (Array.isArray(value) && Number.isInteger(value[1])) {
          failures.set(id, value[1]);
        }
      }
    }
  } catch {}
  return durations;
}

export function saveTestDurations(
  configFile: string | undefined,
  previous: Map<string, number>,
  failures: Map<string, number>,
  tests: test.TestCase[]
) {
  const durations = new Map(previous);
  for (const test of tests) {
    const result = test.results[test.results.length - 1];
    if (result && result.status !== 'skipped') {
      /** Most recent first, so the oldest entries are the ones dropped. */
      durations.delete(test.id);
      durations.set(test.id, result.duration);
      /** Flashwright: remember three completed outcomes. A recent failure outweighs two older ones. */
      if (result.status !== 'interrupted') {
        const history = (failures.get(test.id) ?? 0) >> 1;
        failures.set(test.id, history | (test.outcome() === 'unexpected' ? 4 : 0));
      }
    }
  }
  const entries = [...durations].slice(-maxEntries).map(([id, ms]) => {
    const history = failures.get(id);
    return [id, history ? [ms, history] : ms];
  });
  try {
    fs.mkdirSync(durationsDir, { recursive: true });
    const file = durationsFile(configFile);
    /** Write a sibling file and rename it, so concurrent runs never read a partial file. */
    const temporary = `${file}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(entries)));
    fs.renameSync(temporary, file);
    pruneDurationFiles();
  } catch {}
}

/** Keeps the files of the most recently run configs. */
function pruneDurationFiles() {
  const names = fs.readdirSync(durationsDir);
  if (names.length <= maxFiles) {
    return;
  }
  const files = names
    .map(name => path.join(durationsDir, name))
    .map(file => ({ file, mtime: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 }));
  files.sort((a, b) => b.mtime - a.mtime);
  for (const { file } of files.slice(maxFiles)) {
    fs.rmSync(file, { force: true });
  }
}

/**
 * Longest groups first, by the summed durations of their tests. Tests without a duration (new or
 * renamed ones) count as the slowest known test. Groups for different kinds of workers keep their
 * original relative order unless agent mode prioritizes a recently failing pool in the same project.
 */
export function orderTestGroupsByDuration(testGroups: TestGroup[], durations: Map<string, number>, failures?: Map<string, number>) {
  const known = testGroups
    .flatMap(group => group.tests)
    .map(test => durations.get(test.id))
    .filter(duration => duration !== undefined);
  if (!known.length) {
    return;
  }
  const unknown = Math.max(...known);
  const estimate = new Map(testGroups.map(group => [group, group.tests.reduce((sum, test) => sum + (durations.get(test.id) ?? unknown), 0)]));
  /** Flashwright: keep projects and worker pools intact. Reorder whole pools within each project
   * so a fast failure behind a different worker fixture can start early without extra switches.
   */
  const projects = new Map<string, Map<string, TestGroup[]>>();
  const priority = new Map<TestGroup, number>();
  for (const group of testGroups) {
    let pools = projects.get(group.projectId);
    if (!pools) {
      pools = new Map();
      projects.set(group.projectId, pools);
    }
    if (!pools.has(group.workerHash)) {
      pools.set(group.workerHash, []);
    }
    pools.get(group.workerHash)!.push(group);
    priority.set(
      group,
      group.tests.reduce((max, test) => Math.max(max, failures?.get(test.id) ?? 0), 0)
    );
  }
  const rank = (group: TestGroup) => priority.get(group)!;
  const ordered = [...projects.values()].flatMap(pools =>
    [...pools.values()]
      .map(groups => groups.sort((a, b) => rank(b) - rank(a) || estimate.get(b)! - estimate.get(a)!))
      .sort((a, b) => rank(b[0]) - rank(a[0]))
      .flat()
  );
  testGroups.splice(0, testGroups.length, ...ordered);
}
