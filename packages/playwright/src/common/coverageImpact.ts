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
 * Flashwright: per-test V8 function coverage collected in workers and accumulated in the runner
 * so --only-changed can select tests that executed modified app functions (see runner/coverageImpact.ts).
 */

/** 1-based inclusive [startLine, endLine] range in an original source file. */
export type FunctionLineRange = [number, number];

export type FileCoverageSummary = {
  /** All defined function ranges in this source file. */
  allFunctions: FunctionLineRange[];
  /** Function ranges that executed during the test. */
  executedFunctions: FunctionLineRange[];
};

export type TestCoverageRecord = {
  /** Browser name used by the test (e.g. 'chromium', 'firefox', 'webkit'). */
  browser: string;
  /** True when the test used a non-Chromium browser or loaded scripts that could not be mapped to source files. */
  incomplete: boolean;
  /** Repo-relative posix file path to recorded function coverage. */
  files: Record<string, FileCoverageSummary>;
};

const recorded = new Map<string, TestCoverageRecord>();

export function clearRecordedCoverage() {
  recorded.clear();
}

export function recordTestCoverage(params: { testId: string; record: TestCoverageRecord }) {
  recorded.set(params.testId, params.record);
}

export function takeRecordedCoverage(): Map<string, TestCoverageRecord> {
  const copy = new Map(recorded);
  recorded.clear();
  return copy;
}
