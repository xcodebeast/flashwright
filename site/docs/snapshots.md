---
title: Snapshots
description: Accept the changes of the last run without running it again, and delete the files no test uses anymore.
---

## Accept changes without a rerun

You changed a color on purpose, and `toHaveScreenshot()` fails in twelve places. You've looked at the diffs and they're right. Normally you'd run the tests again with `--update-snapshots`. But the new screenshots already exist, the failed run made them:

```bash
npx playwright accept-snapshots
```

```txt
Accepted 1 snapshot:
  tests/home.spec.ts-snapshots/home-linux.png
```

It copies what the last run produced over the expected files. If a retry matched in the end, there's nothing to accept for that test.

This also works with files from CI, which is handy when only CI has the right operating system. Download the run's `test-results` folder and point to the manifest in it:

```bash
npx playwright accept-snapshots --manifest ci-results/.last-run-snapshots.json
```

## Delete snapshots no test uses

Rename a screenshot or delete a test, and its old file stays in the repository. After a full run, Flashwright knows which files were used:

```bash
npx playwright test --prune-snapshots
```

```txt
Pruned 1 stale snapshot:
  tests/home.spec.ts-snapshots/hero-linux.png
```

It's careful about what counts as unused:

- It only deletes after a complete run that passed. With filters, shards or `.only`, it refuses.
- If a test file has skipped tests, all its snapshots stay.
- Snapshots of other operating systems stay.
- It works with the default folder layout and with `__snapshots__/{testFilePath}/{arg}{ext}`. With other templates it refuses.
