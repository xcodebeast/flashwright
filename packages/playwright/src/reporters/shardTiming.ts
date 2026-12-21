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
 * Flashwright: what merge-reports does with the timing of the merged shards. It checks that all of
 * them were planned from the same durations, saves the measured durations for the next run and
 * shows how evenly the shards were loaded (see runner/sharedTestDurations.ts).
 */

import { msToString } from '@isomorphic/formatUtils';

import { saveSharedTestDurations } from '../runner/sharedTestDurations';
import { relativeFilePath } from '../util';

import type { BlobReportMetadata, JsonConfig, JsonEvent, JsonFullResult } from '../isomorphic/teleReceiver';

type ShardReport = {
  metadata: BlobReportMetadata;
  config: JsonConfig;
  fullResult: JsonFullResult;
};

type Shard = { total: number; current: number };

/** Smaller savings aren't worth showing. */
const minSavingRatio = 0.05;
const minSavingMs = 1000;

export class ShardTiming {
  private readonly _runs: ShardReport[][];
  private readonly _durations = new Map<string, number>();

  constructor(reports: ShardReport[]) {
    const sharded = reports.filter(report => (report.metadata.shard?.total ?? 0) > 1);
    this._runs = [...groupBy(sharded, runKey).values()];
  }

  /** Throws when shards of one run split the tests by different durations. */
  checkPlans() {
    const planned = this._runs.flat().filter(report => report.metadata.shardPlan);
    const splitsOfSameTests = groupBy(planned, report => `${runKey(report)}\n${report.metadata.shardPlan!.tests}`);
    for (const reports of splitsOfSameTests.values()) {
      const shards = new Set(reports.map(report => shardOf(report).current));
      const durations = new Set(reports.map(report => report.metadata.shardPlan!.durations));
      /** A shard that is there twice comes from another run, for example on another system, with a plan of its own. */
      const isOneRun = shards.size === reports.length;
      if (isOneRun && durations.size > 1) {
        throw new Error(differentPlansMessage(reports));
      }
    }
  }

  /** Takes the events of one report, before merging changes their test ids. */
  addTestEvents(events: JsonEvent[]) {
    if (!this._runs.length) {
      return;
    }
    const lastAttempts = new Map<string, number>();
    for (const event of events) {
      if (event.method === 'onTestEnd' && event.params.result.status !== 'skipped') {
        lastAttempts.set(event.params.test.testId, event.params.result.duration);
      }
    }
    for (const [testId, duration] of lastAttempts) {
      this._durations.set(testId, Math.max(duration, this._durations.get(testId) ?? 0));
    }
  }

  async saveDurations(file: string | undefined): Promise<string[]> {
    if (!file || !this._durations.size) {
      return [];
    }
    try {
      await saveSharedTestDurations(file, this._durations);
    } catch (e) {
      return [`could not save test durations to ${relativeFilePath(file)}: ${e.message}`];
    }
    return [`saved test durations to ${relativeFilePath(file)}, restore it before the next run to balance its shards`];
  }

  formatProfile(): string[] {
    return this._runs.filter(run => run.length > 1).flatMap(run => this._formatRun(run));
  }

  private _formatRun(run: ShardReport[]): string[] {
    const wallTimes = run.map(report => report.fullResult.duration);
    const slowest = Math.max(...wallTimes);
    const name = runName(run[0]);
    const lines = [`shard timing${name ? ` (${name})` : ''}:`];
    for (const report of run) {
      const { current, total } = shardOf(report);
      const wallTime = report.fullResult.duration;
      const comparison = wallTime === slowest ? 'slowest' : `done ${msToString(slowest - wallTime)} before the slowest`;
      lines.push(`  ${current}/${total}  ${msToString(wallTime).padEnd(6)} ${comparison}`);
    }
    const isComplete = new Set(run.map(report => shardOf(report).current)).size === shardOf(run[0]).total;
    const balanced = this._balancedWallTime(wallTimes);
    if (isComplete && slowest - balanced > Math.max(minSavingMs, slowest * minSavingRatio)) {
      lines.push(`  evenly loaded shards would take about ${msToString(balanced)} instead of ${msToString(slowest)}`);
    }
    return lines;
  }

  private _balancedWallTime(wallTimes: number[]): number {
    const average = wallTimes.reduce((sum, time) => sum + time, 0) / wallTimes.length;
    /** However the tests are split, the run lasts as long as its longest test. */
    let longestTest = 0;
    for (const duration of this._durations.values()) {
      longestTest = Math.max(longestTest, duration);
    }
    return Math.max(average, longestTest);
  }
}

function runKey(report: ShardReport): string {
  return `${runName(report)}\n${shardOf(report).total}`;
}

function runName(report: ShardReport): string {
  return [report.metadata.name, ...(report.config.tags ?? [])].filter(Boolean).join(' ');
}

function shardOf(report: ShardReport): Shard {
  return report.metadata.shard!;
}

function differentPlansMessage(reports: ShardReport[]): string {
  const usedFiles = reports.map(report => {
    const { current, total } = shardOf(report);
    const { durations } = report.metadata.shardPlan!;
    return `  shard ${current}/${total}: ${durations ? `file ${durations.slice(0, 8)}` : 'no file'}`;
  });
  return [
    `The shards split the tests by different test durations files, so some tests`,
    `may have run twice and others not at all:`,
    ``,
    ...usedFiles,
    ``,
    `Give every shard of a run the same file, also when only some of them are re-run,`,
    `and run all shards again. See https://flashwright.dev/docs/sharding`,
  ].join('\n');
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}
