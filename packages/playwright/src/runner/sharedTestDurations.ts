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
 * Flashwright: CI machines start without the durations of earlier runs (see testDurations.ts), so
 * merge-reports saves them to a file for CI to restore before the next run. Shards that find it
 * split the tests by how long they take instead of how many there are. All shards of a run must
 * read the same file: with different ones, they would run some tests twice and others never. Each
 * blob report therefore records what its shard was planned from, and merge-reports compares them.
 */

import fs from 'fs';
import path from 'path';

import { calculateSha1 } from '@utils/crypto';

import type { TestGroup } from './testGroups';
import type { FullConfig } from '../../types/testReporter';
import type * as test from '../common/test';

/** What decided which tests a shard ran. Shards of one run have equal plans. */
export type ShardPlan = {
  /** Hash of the tests that were split between the shards. */
  tests: string;
  /** Hash of the durations file, or null without one. */
  durations: string | null;
};

type SharedTestDurations = {
  hash: string | null;
  durations: Map<string, number>;
};

/** Tests that a partial run did not include keep their duration, up to this many tests in total. */
const maxEntries = 20000;

const plans = new WeakMap<FullConfig, ShardPlan>();

export function shardPlan(config: FullConfig): ShardPlan | undefined {
  return plans.get(config);
}

export function recordShardPlan(config: FullConfig, testGroups: TestGroup[], durationsHash: string | null) {
  const testIds = testGroups.flatMap(group => group.tests.map(test => test.id));
  plans.set(config, { tests: calculateSha1(testIds.sort().join('\n')), durations: durationsHash });
}

export function loadSharedTestDurations(file: string | undefined): SharedTestDurations {
  const content = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  if (content === undefined) {
    return { hash: null, durations: new Map() };
  }
  return { hash: calculateSha1(content), durations: parseDurations(content) };
}

/** A file that can't be read as durations counts as empty: the tests are split by their number. */
function parseDurations(content: string): Map<string, number> {
  try {
    const entries = Object.entries(JSON.parse(content).durations);
    return new Map(entries.filter((entry): entry is [string, number] => Number.isFinite(entry[1])));
  } catch {
    return new Map();
  }
}

export async function saveSharedTestDurations(file: string, measured: Map<string, number>) {
  const { durations } = loadSharedTestDurations(file);
  for (const [testId, duration] of measured) {
    /** Most recent last, so the oldest entries are the ones dropped. */
    durations.delete(testId);
    durations.set(testId, duration);
  }
  const entries = [...durations].slice(-Math.max(maxEntries, measured.size));
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, JSON.stringify({ version: 1, durations: Object.fromEntries(entries) }, undefined, 1) + '\n');
}

/**
 * Splits the test groups into consecutive runs of groups, one per shard, so that the longest shard
 * is as short as possible. Keeping neighbours together keeps files and projects whole, so shards
 * don't each start the browsers, web servers and setup projects of all projects. Returns undefined
 * when no duration is known.
 */
export function filterForShardByDuration(
  shard: { total: number; current: number },
  testGroups: TestGroup[],
  durations: Map<string, number>
): Set<TestGroup> | undefined {
  const costs = estimateGroupCosts(testGroups, durations);
  if (!costs) {
    return undefined;
  }
  let tooShort = Math.max(...costs) - 1;
  let longEnough = costs.reduce((sum, cost) => sum + cost, 0);
  while (longEnough - tooShort > 1) {
    const limit = Math.floor((tooShort + longEnough) / 2);
    if (assignShards(costs, limit, shard.total).fits) {
      longEnough = limit;
    } else {
      tooShort = limit;
    }
  }
  const { shardOfGroup } = assignShards(costs, longEnough, shard.total);
  return new Set(testGroups.filter((_, index) => shardOfGroup[index] === shard.current));
}

/** In whole milliseconds. Tests without a known duration count as an average test, skipped ones as nothing. */
function estimateGroupCosts(testGroups: TestGroup[], durations: Map<string, number>): number[] | undefined {
  const isActive = (test: test.TestCase) => test.expectedStatus !== 'skipped';
  const known = testGroups
    .flatMap(group => group.tests)
    .filter(isActive)
    .map(test => durations.get(test.id))
    .filter(duration => duration !== undefined);
  if (!known.length) {
    return undefined;
  }
  const average = known.reduce((sum, duration) => sum + duration, 0) / known.length;
  return testGroups.map(group => Math.ceil(group.tests.filter(isActive).reduce((sum, test) => sum + (durations.get(test.id) ?? average), 0)));
}

/** Fills one shard after the other up to the limit, leaving at least one group for each shard to come. */
function assignShards(costs: number[], limit: number, shardTotal: number): { shardOfGroup: number[]; fits: boolean } {
  let shard = 1;
  let shardCost = 0;
  const shardOfGroup = costs.map((cost, index) => {
    const isFull = shardCost + cost > limit;
    const laterShardsNeedTheRest = costs.length - index <= shardTotal - shard;
    if (index > 0 && (isFull || laterShardsNeedTheRest)) {
      shard++;
      shardCost = 0;
    }
    shardCost += cost;
    return shard;
  });
  return { shardOfGroup, fits: shard <= shardTotal };
}
