---
title: Shards that take equally long
description: Split your tests over CI machines by how long they take instead of how many there are.
---

```facts
Option: `testDurationsFile`
Default: `'test-durations.json'` next to your config
Works with: `--shard` and `merge-reports`
Since: 1.64.1-flashwright.18
```

`--shard=1/3` gives every machine a third of the tests. But tests aren't equally long, so one machine often gets the slow ones and the others wait for it. If the durations of an earlier run are there, Flashwright gives every machine about the same amount of work instead.

Here are six test files on three machines, before and after:

```timeline
Split by number: 4.9 s
Shard 1 | *admin 2.4 | *billing 2.4
Shard 2 | cart .6 | help .6 | ~ idle 3.6
Shard 3 | login .6 | search .6 | ~ idle 3.6
Split by time: 2.5 s
Shard 1 | *admin 2.4
Shard 2 | *billing 2.4
Shard 3 | cart .6 | help .6 | login .6 | search .6
```

## See how your shards are doing

You don't have to set anything up for this part. Merge the reports of your shards as usual, and `merge-reports` tells you how evenly they were loaded:

```bash
npx playwright merge-reports --reporter=html ./all-blob-reports
```

```txt
shard timing:
  1/3  4.9s   slowest
  2/3  1.2s   done 3.7s before the slowest
  3/3  1.3s   done 3.7s before the slowest
  evenly loaded shards would take about 2.5s instead of 4.9s
saved test durations to test-durations.json, restore it before the next run to balance its shards
```

## Set it up on GitHub Actions

`merge-reports` has saved the durations to `test-durations.json`. Now the next run needs that file. This workflow keeps it in the Actions cache:

```yaml title=".github/workflows/tests.yml"
jobs:
  # 1. Pick the latest durations, once, for all shards of this run.
  durations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
        with:
          path: test-durations.json
          key: test-durations-plan-${{ github.run_id }}
          restore-keys: test-durations-result-

  # 2. Every shard reads that same file.
  test:
    needs: durations
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        shard: [1, 2, 3]
    steps:
      - uses: actions/checkout@v7
      - run: npm ci && npx playwright install --with-deps
      - uses: actions/cache/restore@v6
        with:
          path: test-durations.json
          key: test-durations-plan-${{ github.run_id }}
      - run: npx playwright test --reporter=blob --shard=${{ matrix.shard }}/3
      - uses: actions/upload-artifact@v7
        if: ${{ !cancelled() }}
        with:
          name: blob-report-${{ matrix.shard }}
          path: blob-report

  # 3. Merge the reports and save the new durations.
  report:
    needs: test
    if: ${{ !cancelled() }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: npm ci
      - uses: actions/download-artifact@v8
        with:
          path: all-blob-reports
          pattern: blob-report-*
          merge-multiple: true
      - uses: actions/cache/restore@v6
        with:
          path: test-durations.json
          key: test-durations-plan-${{ github.run_id }}
      - run: npx playwright merge-reports --reporter=html ./all-blob-reports
      - uses: actions/cache/save@v6
        with:
          path: test-durations.json
          key: test-durations-result-${{ github.run_id }}-${{ github.run_attempt }}
```

The first run finds no file and splits by number, as before. From the second run on, the shards are balanced. Add `test-durations.json` to your `.gitignore`.

On another CI service, do the same with its cache: restore one file for the whole run, and save the new one after merging.

## Every shard needs the same file

Each shard works out on its own which tests are its share. If two shards read different files, they come to different conclusions, and some tests run twice while others don't run at all. That's why the workflow picks the file in its own job: a shard you re-run tomorrow still gets today's file.

If it goes wrong anyway, you'll know. Every shard records which file it used, and `merge-reports` fails when they differ:

```txt
The shards split the tests by different test durations files, so some tests
may have run twice and others not at all:

  shard 1/2: no file
  shard 2/2: file 1f0c9a7e
```

## Good to know

- Tests that aren't in the file yet count as average ones.
- Files and their neighbours stay together, so a shard doesn't have to load every file and start every project's server. A file that isn't `fullyParallel` is never split.
- One very long test still limits you: no split makes the run shorter than its longest test.
- `testDurationsFile: null` turns this off, for reading and for writing.
