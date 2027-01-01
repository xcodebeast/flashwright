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
 * Flashwright: persists per-test V8 function coverage and uses it during --only-changed to select
 * tests that executed modified app functions. When a change is outside any known function, every
 * test that loaded the file is selected. When unsure (missing coverage file, unknown/unmapped files
 * like CSS/server/config/lockfiles, new tests, non-Chromium tests, or tests with unmapped scripts),
 * falls back conservatively to running the affected or full suite so tests are never silently skipped.
 */

import childProcess from 'child_process';
import fs from 'fs';
import path from 'path';

import { calculateSha1 } from '@utils/crypto';
import { toPosixPath } from '@utils/fileUtils';

import type { FunctionLineRange, TestCoverageRecord } from '../common/coverageImpact';
import type * as test from '../common/test';

export type StoredCoverageData = {
  version: 1;
  gitTree?: string;
  files: Record<string, { sha1?: string; functions: FunctionLineRange[] }>;
  tests: Record<
    string,
    {
      browser: string;
      incomplete: boolean;
      files: Record<string, number[]>;
    }
  >;
};

export type DiffHunk = {
  /** 1-based start line in the old file (0 for pure insertion before line 1). */
  oldStart: number;
  /** Number of old lines replaced/deleted (0 for pure insertion after oldStart). */
  oldCount: number;
};

export type CoverageSelectionResult = {
  /** True when coverage data was used to select tests; false falls back to static --only-changed. */
  usedCoverage: boolean;
  /** True when an unmapped or non-JS change requires running all tests. */
  runAll: boolean;
  /** Selected test IDs when usedCoverage is true and runAll is false. */
  selectedTestIds: Set<string>;
};

const kMaxStoredTests = 20000;

export function loadCoverageImpact(file: string | undefined): StoredCoverageData | undefined {
  if (!file || !fs.existsSync(file)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed?.version !== 1 || typeof parsed.files !== 'object' || typeof parsed.tests !== 'object') {
      return undefined;
    }
    return parsed as StoredCoverageData;
  } catch {
    return undefined;
  }
}

export function saveCoverageImpact(
  file: string | undefined,
  configDir: string,
  recorded: Map<string, TestCoverageRecord>,
  failedTestIds?: Set<string>
) {
  if (!file || (!recorded.size && !failedTestIds?.size)) {
    return;
  }
  const existing = loadCoverageImpact(file);
  if (!existing && !recorded.size) {
    return;
  }
  const gitRoot = resolveGitRoot(configDir);
  const filesMap = new Map<string, { sha1?: string; fnIndex: Map<string, number> }>();
  const testsMap = new Map<string, { browser: string; incomplete: boolean; files: Record<string, number[]> }>();

  if (existing) {
    for (const [relPath, entry] of Object.entries(existing.files)) {
      const fnIndex = new Map<string, number>();
      for (const range of entry.functions) {
        fnIndex.set(rangeKey(range), fnIndex.size);
      }
      filesMap.set(relPath, { sha1: entry.sha1, fnIndex });
    }
    for (const [testId, entry] of Object.entries(existing.tests)) {
      testsMap.set(testId, entry);
    }
  }

  /** Invalidate prior coverage for tests that failed on this recording run. */
  if (failedTestIds) {
    for (const testId of failedTestIds) {
      testsMap.delete(testId);
    }
  }

  for (const [testId, record] of recorded) {
    const testFiles: Record<string, number[]> = {};
    for (const [relPath, summary] of Object.entries(record.files)) {
      let fileRecord = filesMap.get(relPath);
      const currentSha1 = hashFileOnDisk(path.resolve(gitRoot, relPath));
      /**
       * If the file content changed since previous records, reset its function table so stale
       * line numbers are never mixed with newly recorded line numbers.
       */
      if (!fileRecord || (currentSha1 && fileRecord.sha1 && fileRecord.sha1 !== currentSha1)) {
        fileRecord = { sha1: currentSha1, fnIndex: new Map() };
        filesMap.set(relPath, fileRecord);
      } else if (currentSha1 && !fileRecord.sha1) {
        fileRecord.sha1 = currentSha1;
      }
      const { fnIndex } = fileRecord;
      for (const range of summary.allFunctions) {
        const key = rangeKey(range);
        if (!fnIndex.has(key)) {
          fnIndex.set(key, fnIndex.size);
        }
      }
      const executedIndices: number[] = [];
      for (const range of summary.executedFunctions) {
        const key = rangeKey(range);
        let idx = fnIndex.get(key);
        if (idx === undefined) {
          idx = fnIndex.size;
          fnIndex.set(key, idx);
        }
        executedIndices.push(idx);
      }
      executedIndices.sort((a, b) => a - b);
      testFiles[relPath] = executedIndices;
    }
    /** Most recent last so oldest entries are pruned first when capping size. */
    testsMap.delete(testId);
    testsMap.set(testId, {
      browser: record.browser,
      incomplete: record.incomplete,
      files: testFiles,
    });
  }

  const keptTests = [...testsMap.entries()].slice(-Math.max(kMaxStoredTests, recorded.size));
  const storedFiles: StoredCoverageData['files'] = {};
  for (const [relPath, { sha1, fnIndex }] of [...filesMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const functions: FunctionLineRange[] = new Array(fnIndex.size);
    for (const [key, idx] of fnIndex) {
      const sep = key.indexOf(':');
      functions[idx] = [Number(key.slice(0, sep)), Number(key.slice(sep + 1))];
    }
    storedFiles[relPath] = { ...(sha1 ? { sha1 } : {}), functions };
  }

  const payload: StoredCoverageData = {
    version: 1,
    gitTree: currentGitTree(configDir),
    files: storedFiles,
    tests: Object.fromEntries(keptTests),
  };

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    /** Atomic write via sibling temp file so concurrent readers never observe partial JSON. */
    const temporary = `${file}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify(payload, undefined, 1) + '\n');
    fs.renameSync(temporary, file);
  } catch {}
}

export function createCoverageOnlyChangedFilter(params: {
  baseCommit: string;
  configDir: string;
  coverageFile: string | undefined;
  durationsFile: string | undefined;
  outputDirs: string[];
  allChangedFiles: string[];
  staticChangedTestFiles: Set<string>;
  allLoadedTestFiles: Set<string>;
}): (test: test.TestCase) => boolean {
  const { baseCommit, configDir, coverageFile, durationsFile, outputDirs, allChangedFiles, staticChangedTestFiles, allLoadedTestFiles } = params;
  const stored = loadCoverageImpact(coverageFile);
  if (!stored || !Object.keys(stored.tests).length) {
    return t => staticChangedTestFiles.has(t.location.file);
  }

  const gitRoot = resolveGitRoot(configDir);
  const ignoredPaths = new Set<string>();
  if (coverageFile) {
    ignoredPaths.add(path.resolve(coverageFile));
  }
  if (durationsFile) {
    ignoredPaths.add(path.resolve(durationsFile));
  }
  const ignoredDirs = outputDirs.map(dir => path.resolve(dir));

  const loadedTestFileSet = new Set([...allLoadedTestFiles].map(f => path.resolve(f)));
  const appChangedFiles: string[] = [];
  for (const file of allChangedFiles) {
    const resolved = path.resolve(file);
    if (ignoredPaths.has(resolved) || ignoredDirs.some(dir => resolved === dir || resolved.startsWith(dir + path.sep))) {
      continue;
    }
    if (loadedTestFileSet.has(resolved) || staticChangedTestFiles.has(resolved)) {
      continue;
    }
    appChangedFiles.push(resolved);
  }

  if (!appChangedFiles.length) {
    return t => staticChangedTestFiles.has(t.location.file);
  }

  const matchedTestIds = new Set<string>();
  for (const absFile of appChangedFiles) {
    const rel = path.relative(gitRoot, absFile);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return () => true;
    }
    const posixRel = toPosixPath(rel);
    const fileEntry = stored.files[posixRel];
    if (!fileEntry) {
      /** Unknown file (e.g. CSS, server code, config, lockfile, untracked app file): run all tests. */
      return () => true;
    }

    /**
     * Verify that the git diff base matches the exact file content whose function line ranges
     * were recorded. If the file moved or shifted since recording, fall back to all tests that
     * loaded it rather than risking a false negative from stale line numbers.
     */
    const diffBase = resolveMatchingDiffBase(baseCommit, stored.gitTree, gitRoot, posixRel, fileEntry.sha1);
    if (!diffBase) {
      selectTestsLoadingFile(stored, posixRel, matchedTestIds);
      continue;
    }

    const hunks = gitDiffOldHunks(diffBase, gitRoot, posixRel);
    if (!hunks) {
      /** Binary or unparseable diff: conservatively run every test that loaded this file. */
      selectTestsLoadingFile(stored, posixRel, matchedTestIds);
      continue;
    }

    const { selectAllLoaders, matchedFunctionIndices } = matchHunksToFunctions(hunks, fileEntry.functions);
    if (selectAllLoaders) {
      selectTestsLoadingFile(stored, posixRel, matchedTestIds);
    } else if (matchedFunctionIndices.size > 0) {
      for (const [testId, testEntry] of Object.entries(stored.tests)) {
        const executed = testEntry.files[posixRel];
        if (!executed) {
          continue;
        }
        if (executed.some(idx => matchedFunctionIndices.has(idx))) {
          matchedTestIds.add(testId);
        }
      }
    }
  }

  return t => {
    if (staticChangedTestFiles.has(t.location.file)) {
      return true;
    }
    const entry = stored.tests[t.id];
    /** Conservative fallback: new tests, non-Chromium tests, and tests with unmapped scripts run on app changes. */
    if (!entry || entry.incomplete || entry.browser !== 'chromium') {
      return true;
    }
    return matchedTestIds.has(t.id);
  };
}

function selectTestsLoadingFile(stored: StoredCoverageData, posixRel: string, selectedTestIds: Set<string>) {
  for (const [testId, testEntry] of Object.entries(stored.tests)) {
    if (Object.prototype.hasOwnProperty.call(testEntry.files, posixRel)) {
      selectedTestIds.add(testId);
    }
  }
}

/**
 * Maps unified diff old-file hunks to function indices.
 * For each modified/deleted line, picks the innermost (smallest span) function containing it.
 * For a pure insertion (oldCount === 0) after oldStart, the insertion is only inside a function
 * when strictly between oldStart and oldStart + 1 inside that function's span; insertions before
 * line 1 or right after a function's closing line are treated as outside any function.
 * If any changed position lies outside all known functions, signals that all tests loading the file must run.
 */
export function matchHunksToFunctions(
  hunks: DiffHunk[],
  functions: FunctionLineRange[]
): { selectAllLoaders: boolean; matchedFunctionIndices: Set<number> } {
  const matchedFunctionIndices = new Set<number>();
  if (!hunks.length) {
    return { selectAllLoaders: true, matchedFunctionIndices };
  }
  for (const { oldStart, oldCount } of hunks) {
    if (oldCount === 0) {
      if (oldStart <= 0) {
        return { selectAllLoaders: true, matchedFunctionIndices };
      }
      const innermost = findInnermostFunctions(functions, (fnStart, fnEnd) => fnStart <= oldStart && oldStart + 1 <= fnEnd);
      if (!innermost.length) {
        return { selectAllLoaders: true, matchedFunctionIndices };
      }
      for (const idx of innermost) {
        matchedFunctionIndices.add(idx);
      }
      continue;
    }
    const endLine = oldStart + oldCount - 1;
    for (let line = oldStart; line <= endLine; line++) {
      const innermost = findInnermostFunctions(functions, (fnStart, fnEnd) => line >= fnStart && line <= fnEnd);
      if (!innermost.length) {
        return { selectAllLoaders: true, matchedFunctionIndices };
      }
      for (const idx of innermost) {
        matchedFunctionIndices.add(idx);
      }
    }
  }
  return { selectAllLoaders: false, matchedFunctionIndices };
}

function findInnermostFunctions(functions: FunctionLineRange[], predicate: (fnStart: number, fnEnd: number) => boolean): number[] {
  let bestSpan = Number.MAX_SAFE_INTEGER;
  const innermost: number[] = [];
  for (let i = 0; i < functions.length; i++) {
    const [fnStart, fnEnd] = functions[i];
    if (predicate(fnStart, fnEnd)) {
      const span = fnEnd - fnStart;
      if (span < bestSpan) {
        bestSpan = span;
        innermost.length = 0;
        innermost.push(i);
      } else if (span === bestSpan) {
        innermost.push(i);
      }
    }
  }
  return innermost;
}

export function parseUnifiedDiffHunks(diffOutput: string): DiffHunk[] | undefined {
  if (diffOutput.includes('Binary files ')) {
    return undefined;
  }
  const hunks: DiffHunk[] = [];
  const regex = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
  for (const match of diffOutput.matchAll(regex)) {
    const oldStart = Number(match[1]);
    const oldCount = match[2] === undefined ? 1 : Number(match[2]);
    hunks.push({ oldStart, oldCount });
  }
  return hunks.length ? hunks : undefined;
}

function gitDiffOldHunks(baseRef: string, gitRoot: string, posixRel: string): DiffHunk[] | undefined {
  try {
    const output = childProcess.execFileSync('git', ['diff', '-U0', baseRef, '--', posixRel], {
      encoding: 'utf-8',
      stdio: 'pipe',
      cwd: gitRoot,
    });
    return parseUnifiedDiffHunks(output);
  } catch {
    return undefined;
  }
}

function resolveMatchingDiffBase(
  baseCommit: string,
  recordedTree: string | undefined,
  gitRoot: string,
  posixRel: string,
  recordedSha1: string | undefined
): string | undefined {
  if (!recordedSha1) {
    /** Older coverage records without per-file hashes: require matching tree hash. */
    if (!recordedTree) {
      return undefined;
    }
    return gitTreeOf(baseCommit, gitRoot) === recordedTree ? baseCommit : undefined;
  }
  if (hashGitBlob(baseCommit, gitRoot, posixRel) === recordedSha1) {
    return baseCommit;
  }
  if (recordedTree && hashGitBlob(recordedTree, gitRoot, posixRel) === recordedSha1) {
    return recordedTree;
  }
  return undefined;
}

function hashFileOnDisk(absPath: string): string | undefined {
  try {
    return calculateSha1(fs.readFileSync(absPath));
  } catch {
    return undefined;
  }
}

function hashGitBlob(ref: string, gitRoot: string, posixRel: string): string | undefined {
  try {
    const content = childProcess.execFileSync('git', ['show', `${ref}:${posixRel}`], {
      stdio: ['ignore', 'pipe', 'ignore'],
      cwd: gitRoot,
    });
    return calculateSha1(content);
  } catch {
    return undefined;
  }
}

function gitTreeOf(ref: string, gitRoot: string): string | undefined {
  try {
    return childProcess.execFileSync('git', ['rev-parse', `${ref}^{tree}`], { encoding: 'utf-8', stdio: 'pipe', cwd: gitRoot }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function resolveGitRoot(cwd: string): string {
  try {
    return childProcess.execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf-8', stdio: 'pipe', cwd }).trim() || cwd;
  } catch {
    return cwd;
  }
}

function currentGitTree(cwd: string): string | undefined {
  try {
    return childProcess.execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf-8', stdio: 'pipe', cwd }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function rangeKey(range: FunctionLineRange): string {
  return `${range[0]}:${range[1]}`;
}
