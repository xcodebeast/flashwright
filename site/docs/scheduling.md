---
title: Test order and workers
description: Start the slowest tests first, and let workers share a process when memory is tight.
---

## Longest tests first

```facts
Option: `testOrder`
Default: `'longest-first'`
Command line: `--test-order`
```

A run with several workers is done when its last worker is. If your slowest test happens to start last, the other workers sit idle while it finishes. Flashwright remembers how long each test took and starts the long ones first.

```timeline
testOrder: 'file'
Worker 1 | login 2 | search 2 | *checkout 6
Worker 2 | profile 2 | settings 2 | ~ idle 6
testOrder: 'longest-first'
Worker 1 | *checkout 6
Worker 2 | login 2 | search 2 | profile 2 | settings 2
```

The times come from your previous run on the same machine. On CI, where every machine is new, they come from the [file that merge-reports saves](sharding.md). With one worker, tests keep the order of the files.

If some tests only pass when others ran before them, keep Playwright's order while you fix them:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testOrder: 'file',
});
```

## Several workers in one process

```facts
Option: `workersPerProcess`
Default: `1`
Command line: `--workers-per-process`
```

Each worker normally has its own Node.js process and its own browser. When memory is what limits you, let workers share them:

```bash
npx playwright test --workers=4 --workers-per-process=4
```

| 4 workers on the TodoMVC suite | Memory | Speed |
| --- | --- | --- |
| `1` per process | 795 MB | |
| `2` per process | 590 MB | 1.08× faster |
| `4` per process | 493 MB | 1.12× faster |

Every worker still runs one test at a time, with its own contexts and its own `process.env`. But tests that run at the same time share global variables, and if one calls `process.exit()`, closes the browser or crashes it, the others go down with it. Leave it at `1` if your fixtures keep state in global variables.

## Workers that start early

There's nothing to configure here, but it explains what you see in a process list: workers and browsers start while the config is still being read, and a spare worker is ready once a test fails, because a failure needs a new one. A worker whose tests don't use a browser closes the one it got.
