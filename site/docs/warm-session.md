---
title: Warm session
description: After a local run, Flashwright keeps the browsers open for the next one. Re-running a test then takes a fraction of a second.
---

```facts
Default: on, except on CI, on Windows and while debugging
Turn it off: `FLASHWRIGHT_SESSION=0`
Turn it on: `FLASHWRIGHT_SESSION=1`
```

You change a line and run the test again. Most of the time you wait for isn't the test, it's Node.js, the config and the browser starting up. The first `npx playwright test` in a project therefore leaves a small session in the background, and the next run takes over its browsers.

```timeline
Without a session
Run 1 | start 5 | *test 1
Run 2 | start 5 | *test 1
With a session
Run 1 | start 5 | *test 1
Run 2 | *test 1
```

| Run again after 1.5 s | Playwright | Flashwright | With a warm session |
| --- | --- | --- | --- |
| One TodoMVC test | 652 ms | 234 ms | **72 ms** |
| TodoMVC suite, 4 workers | 1751 ms | 710 ms | **490 ms** |
| Shop app, 4 workers | 2563 ms | 1182 ms | **988 ms** |

## Is it safe?

The session starts fresh Node.js processes in advance for each run, so changes to your tests, config and environment variables are picked up. The browser context is reset as it is [between two tests](isolation.md#what-is-reset). If you change an environment variable such as your test server's port, the first run with that value starts without a prepared runner. If you switch between two or three values, they all stay warm.

## What it costs

Memory, while it waits: about 0.4 GB after running one test and 1 GB after a suite with 4 workers. Runs with different environment variables or terminal sizes can't share it, so each kind gets its own. Only the three most recent kinds are kept; a fourth one replaces the oldest, without interrupting a run. It goes away five minutes after your last run. To change that, give it a number of seconds:

```bash
export FLASHWRIGHT_SESSION_TIMEOUT=60
```

On CI, tests usually run once, so there's nothing to keep a session for. If a job runs `playwright test` several times in a row, turn it on with `FLASHWRIGHT_SESSION=1`.
