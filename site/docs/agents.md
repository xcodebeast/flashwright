---
title: Coding agents
description: Short output, a JSON summary and fast re-runs for Claude Code, Codex, Cursor and others.
---

When a coding agent runs your tests, every line of output costs it context. Flashwright notices that an agent started the run and prints only what helps to fix something. You don't have to configure anything.

```txt
Running 3 tests using 3 workers
  ✘ tests/logout.spec.ts:2:5 › logs out

  1) tests/logout.spec.ts:2:5 › logs out

    Error: expect(locator).toBeVisible() failed

    Locator: getByRole('button', { name: 'Logout' })
    ...
          - similar buttons: getByRole('button', { name: 'Log out' })

  1 failed
    tests/logout.spec.ts:2:5 › logs out
  2 passed (1.7s)

  Rerun the failures: npx playwright test --last-failed
  Summary: test-results/summary.json
```

## Agent mode

```facts
Option: `agentMode`
Default: on when Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot CLI or a tool that sets `AI_AGENT` runs the tests
Environment: `FLASHWRIGHT_AGENT_MODE=1` or `0`
```

- Passing tests print nothing, and neither do their `console.log` calls. 201 tests with one failure take 26 lines instead of 425.
- If 40 tests fail for the same reason, you see the error once, followed by the list of tests.
- The HTML report is still written, but never opened.

If you pass `--reporter`, that one is used.

## The JSON summary

Agent mode also writes `test-results/summary.json`, so an agent or script doesn't have to read terminal output:

```json title="test-results/summary.json"
{
  "outcome": "failed",
  "counts": { "total": 3, "passed": 2, "failed": 1, "flaky": 0, "skipped": 0 },
  "failures": [
    {
      "title": "logs out",
      "location": "tests/logout.spec.ts:2:5",
      "errors": [{ "message": "Error: expect(locator).toBeVisible() failed ..." }],
      "rerun": "npx playwright test tests/logout.spec.ts:2"
    }
  ],
  "rerun": "npx playwright test --last-failed"
}
```

This is shortened, the real file has more details. `outcome` tells failed tests (`failed`) apart from a file that doesn't load (`error`), a filter that matches nothing (`no-tests`), and a run that was cut short (`timedout` or `interrupted`). [Slow calls](slow-calls.md) are listed in `discouragedCalls`, and [tests that almost failed](near-misses.md) in `nearMisses`.

You can have this file without agent mode too:

```bash
npx playwright test --add-reporter=agent
```

## Fast re-runs

Agents run the same test after every edit. With the [warm session](warm-session.md), that took 72 ms instead of 652 ms in our benchmark. It's on by default outside CI.

## Read only what changed

After each action, Playwright's MCP server gives the agent a new snapshot of the whole page. With this flag, the answer also lists what the action changed, so the agent rarely has to open it:

```bash
npx playwright mcp --snapshot-mode=diff
```

This is the answer to a click on "Add to cart":

```diff
  - generic [ref=e1]:
    - banner [ref=e2]:
-     - link "Cart (0)" [ref=e5] [cursor=pointer]:
+     - link "Cart (1)" [ref=e118] [cursor=pointer]:
+   - status [ref=e119]: Added to cart
```

The lines without a sign show where on the page the change is. If more than half of the page changed, the answer says so and the agent reads the new snapshot.

| | Whole snapshots | Changes only |
| --- | --- | --- |
| Open a dialog on a page with 400 rows | 246 KB | **0.8 KB** |
| Sign in, fill a cart and remove a product | 23 KB | **11 KB** |

Available since 1.64.1-flashwright.19. In a config file, it's `snapshot: { mode: 'diff' }`.

## A faster MCP server

After each action, Playwright's MCP server waits a fixed 500 ms before it answers. With this flag, it answers as soon as the page is quiet:

```bash
npx playwright mcp --adaptive-settle
```

A click that saves something through an API returned in 234 ms instead of 1014 ms.
