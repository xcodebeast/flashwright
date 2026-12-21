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

import fs from 'fs';

import { cliEntrypoint, test, expect, stripAnsi } from './playwright-test-fixtures';

test.describe.configure({ mode: 'parallel' });

/** Every shard adds its blob to the same folder, like CI does when it downloads them all. */
const keepOtherBlobs = { PWTEST_BLOB_DO_NOT_REMOVE: '1' };

const letters = ['a', 'b', 'c', 'd', 'e', 'f'];

function suite(config = '', slowLetters: string[] = []) {
  return {
    'playwright.config.ts': `export default { reporter: 'blob', ${config} };`,
    ...Object.fromEntries(
      letters.map(letter => [
        `${letter}.spec.ts`,
        `
          import { test } from '@playwright/test';
          test('${letter}', async () => {
            console.log('\\n%%${letter}');
            await new Promise(f => setTimeout(f, ${slowLetters.includes(letter) ? 1200 : 0}));
          });
        `,
      ])
    ),
  };
}

const durationsFile = () => test.info().outputPath('test-durations.json');
const readDurations = () => JSON.parse(fs.readFileSync(durationsFile(), 'utf8')).durations as Record<string, number>;
const writeDurations = (durations: Record<string, number>) => fs.writeFileSync(durationsFile(), JSON.stringify({ version: 1, durations }));

test('merge-reports saves durations and the next shards split by them', async ({ runInlineTest, mergeReports }) => {
  const runShard = (shard: string) => runInlineTest(suite(), { shard, workers: 1 }, keepOtherBlobs);

  expect((await runShard('1/2')).outputLines).toEqual(['a', 'b', 'c']);
  const idsOfFirstShard = await test.step('merge the first shard alone', async () => {
    await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
    const ids = Object.keys(readDurations());
    fs.rmSync(durationsFile());
    return ids;
  });
  expect((await runShard('2/2')).outputLines).toEqual(['d', 'e', 'f']);
  const merged = await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  expect(merged.exitCode).toBe(0);
  expect(stripAnsi(merged.output)).toMatch(/shard timing:\n  1\/2  \d+m?s +(slowest|done \d+m?s before the slowest)\n  2\/2  /);
  expect(merged.output).toContain('saved test durations to test-durations.json');

  const durations = readDurations();
  expect(Object.keys(durations)).toHaveLength(6);
  expect(idsOfFirstShard).toHaveLength(3);

  /** The first of the six tests takes as long as the other five together. */
  writeDurations(Object.fromEntries(Object.keys(durations).map(id => [id, id === idsOfFirstShard[0] ? 5000 : 1000])));
  expect((await runShard('1/2')).outputLines).toEqual(['a']);
  expect((await runShard('2/2')).outputLines).toEqual(['b', 'c', 'd', 'e', 'f']);
});

test('every test runs in exactly one shard', async ({ runInlineTest, mergeReports }) => {
  await runInlineTest(suite(), { shard: '1/2' }, keepOtherBlobs);
  await runInlineTest(suite(), { shard: '2/2' }, keepOtherBlobs);
  await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  const [first, second, ...others] = Object.keys(readDurations());
  /** One dominant test, one that takes no time and four that the file doesn't know. */
  writeDurations({ [first]: 90000, [second]: 0 });
  expect(others).toHaveLength(4);

  for (const total of [2, 3, 6, 8]) {
    const lines: string[] = [];
    for (let current = 1; current <= total; current++) {
      const result = await runInlineTest(suite(), { shard: `${current}/${total}`, workers: 1 });
      expect(result.exitCode).toBe(0);
      expect(result.outputLines.length, `shard ${current}/${total}`).toBeGreaterThanOrEqual(current <= letters.length ? 1 : 0);
      lines.push(...result.outputLines);
    }
    expect(lines).toEqual(letters);
  }
});

test('merge-reports shows what evenly loaded shards would save', async ({ runInlineTest, mergeReports }) => {
  const unevenSuite = suite('', ['a', 'b', 'c']);
  await runInlineTest(unevenSuite, { shard: '1/2', workers: 1 }, keepOtherBlobs);
  const incomplete = await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  expect(incomplete.output).not.toContain('evenly loaded');
  fs.rmSync(durationsFile());

  await runInlineTest(unevenSuite, { shard: '2/2', workers: 1 }, keepOtherBlobs);
  const merged = await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  expect(merged.output).toMatch(/evenly loaded shards would take about [12]\.\ds instead of [34]\.\ds/);

  /** The next plan gives each shard its part of the slow tests. */
  const next = await runInlineTest(unevenSuite, { shard: '1/2', workers: 1 }, keepOtherBlobs);
  expect(next.outputLines).toEqual(['a', 'b']);
});

test('merge-reports fails when shards used different durations', async ({ runInlineTest, mergeReports }) => {
  await runInlineTest(suite(), { shard: '1/2' }, keepOtherBlobs);
  writeDurations({});
  await runInlineTest(suite(), { shard: '2/2' }, keepOtherBlobs);
  const merged = await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  expect(merged.exitCode).toBe(1);
  expect(merged.output).toContain('The shards split the tests by different test durations files');
  expect(merged.output).toContain('shard 1/2: no file');
  expect(merged.output).toMatch(/shard 2\/2: file [0-9a-f]{8}/);
});

test('the same shards on two systems may use different durations', async ({ runInlineTest, mergeReports }) => {
  const runSystem = async (tag: string) => {
    for (const shard of ['1/2', '2/2']) {
      const reporter = `reporter: [['blob', { fileName: '${tag}-${shard[0]}.zip' }]], tag: '@${tag}'`;
      await runInlineTest(suite(reporter), { shard }, keepOtherBlobs);
    }
  };
  await runSystem('linux');
  writeDurations({});
  await runSystem('windows');
  const merged = await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  expect(merged.exitCode).toBe(0);
  expect(merged.output).toContain('shard timing (@linux):');
  expect(merged.output).toContain('shard timing (@windows):');
});

test('timing does not mix with a report on stdout', async ({ childProcess, runInlineTest }) => {
  await runInlineTest(suite(), { shard: '1/2' }, keepOtherBlobs);
  await runInlineTest(suite(), { shard: '2/2' }, keepOtherBlobs);
  const merge = childProcess({
    command: ['node', cliEntrypoint, 'merge-reports', 'blob-report', '--reporter', 'json'],
    cwd: test.info().outputPath(),
  });
  await merge.exited;
  expect(JSON.parse(merge.stdout).stats.expected).toBe(6);
  expect(merge.stderr).toContain('shard timing:');
});

test('testDurationsFile moves the file and null turns it off', async ({ runInlineTest, mergeReports }) => {
  const runAndMerge = async (config: string) => {
    await runInlineTest(suite(config), { shard: '1/2' }, keepOtherBlobs);
    await runInlineTest(suite(config), { shard: '2/2' }, keepOtherBlobs);
    return await mergeReports('blob-report', undefined, { additionalArgs: ['-c', 'playwright.config.ts', '--reporter', 'line'] });
  };
  expect((await runAndMerge(`testDurationsFile: null`)).output).not.toContain('saved test durations');
  expect(fs.existsSync(durationsFile())).toBe(false);

  expect((await runAndMerge(`testDurationsFile: './ci/durations.json'`)).exitCode).toBe(0);
  expect(fs.existsSync(test.info().outputPath('ci', 'durations.json'))).toBe(true);
  expect(fs.existsSync(durationsFile())).toBe(false);
});

test('a run without its own durations starts the longest tests of the shared file first', async ({ runInlineTest, mergeReports }) => {
  await runInlineTest(suite(), { shard: '1/2', workers: 1 }, keepOtherBlobs);
  await runInlineTest(suite(), { shard: '2/2', workers: 1 }, keepOtherBlobs);
  await mergeReports('blob-report', undefined, { additionalArgs: ['--reporter', 'line'] });
  const ids = Object.keys(readDurations());
  writeDurations(Object.fromEntries(ids.map((id, index) => [id, 1000 * (index + 1)])));
  /** A machine that has not run these tests: an empty temp folder. */
  const emptyTmp = test.info().outputPath('empty-tmp');
  fs.mkdirSync(emptyTmp);
  /** Both workers have a test before the third one starts. */
  const slowSuite = suite('', letters);
  const result = await runInlineTest(slowSuite, { workers: 2 }, { TMPDIR: emptyTmp, TEMP: emptyTmp, TMP: emptyTmp });
  expect(result.outputLines.slice(0, 2).sort()).toEqual(['e', 'f']);
});
