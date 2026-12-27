# Running tests with agents

[Back to the README](../README.md)

Short test runs matter when an agent checks its work after every edit. Flashwright reduces startup time and keeps passing-test output out of the way:

- [Agent mode](#agent-mode) prints failures and a short summary instead of passing-test noise.
- [Structured summaries](#structured-test-summary) expose outcomes, errors, attachments and rerun commands as JSON.
- [Watch mode](#watch-mode) re-runs affected tests on save and prepares the next run in advance.
- [Warm sessions](#warm-session) keep browsers ready between commands; one measured TodoMVC test re-runs in 72 ms instead of 652 ms.
- [Locator diagnostics](#locator-diagnostics) suggest what the page actually contains when an element never appears.
- [Doctor](#check-the-project-setup) checks whether the project is ready to run without changing it.
- [Adaptive MCP settling](#adaptive-mcp-settling) returns when the page settles instead of after a fixed delay.
- [Page changes in MCP](#page-changes-in-mcp) lists what an action changed instead of making the agent read the whole page again.

## Agent mode

When Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot CLI or a tool that sets `AI_AGENT` runs the tests, an `agent` reporter replaces `list`, `line` and `dot`. It prints nothing for passing tests or their console output, reports the last attempt of each failed test with its output, and ends with the counts and `npx playwright test --last-failed`. No colors, no rules of dashes, and the HTML report is never opened or served. 201 tests with one failure print 26 lines (888 bytes) instead of 425 (17.5 KB).

The first failure prints its diagnostic as soon as its retries finish. In a multi-worker run with the default test order, agent mode starts recently failing groups first within each project. It uses the last three completed outcomes per test on this machine, with the most recent failure taking priority. Tests that share a worker pool stay together. Use `testOrder: 'file'` to keep file order.

If a shared login helper fails 40 tests the same way, the agent reporter prints the error once and lists all 40 tests with their locations. Each keeps its own caller frames, output and attachments. The live failure lines still appear as tests finish.

Grouping requires a single error with the same status, full message, source location and chain of causes. Colors and line endings can differ. A different URL, status code, timeout or call log keeps failures separate. Tests with multiple errors or no error location also stay separate.

`agentMode: true` or `false` in the config sets it, and `FLASHWRIGHT_AGENT_MODE=1` or `0` overrides both. A `--reporter` on the command line and file reporters (`html`, `json`, `junit`, `blob`) are kept. `reporter: 'agent'` works outside agent mode too, with `outputFile` to move the JSON.

### Structured test summary

It also writes `test-results/summary.json`, with an `outcome` that tells apart failed tests (`failed`), errors outside tests such as a file that does not load (`error`), `no-tests`, `timedout` and `interrupted`; the counts; and for each failure its location, error, attachment paths and the command that reruns it. Exit codes stay the same.

When errors repeat, the version 1 summary also includes `failureGroups`. For example, `"failureGroups": [{ "failureIndices": [0, 2] }]` means the first and third entries in `failures` share an error. Indices start at zero. Every failure keeps its original position and details. Grouping compares the full message before the summary shortens it to 40 lines.

When tests make [calls that slow them down](configuration.md#calls-that-slow-tests-down), the summary lists them in `discouragedCalls`, one entry per place, such as `{ "kind": "waitForTimeout", "method": "waitForTimeout", "location": "tests/helpers.ts:3:18", "calls": 3, "tests": 2, "waitMs": 4500 }`. The other kinds are `networkidle` and `ignoredTimeout`.

## Watch mode

`npx playwright test --watch` runs, in the terminal, the tests of each test file you save and of the test files that import a file you save, with the command's filters. This is Playwright's terminal watch mode, exposed without its environment-variable switch. Press `h` for the other commands: run everything, run failures, repeat, change the project, file or title filter, or show the browser.

A saved file's tests report 255 ms after the save instead of 1065 ms (4.2×; one test that opens a page, medians of 9): the changed files run right away instead of after listing every test, and while you read the results the next run's worker starts with its browser, and so does the process that loads test files, with babel already loaded.

## Warm session

Outside CI, the first `playwright test` in a project starts a session in the background. The session keeps the next run's runner process and workers started, and it keeps the browsers: a worker that exits hands its browser to the session instead of closing it, with the context reset as between two tests and with the renderer that has already compiled the application. The next run's first test starts as warm as the second test of a run.

| Run, 1.5 s after the previous one | Playwright | Flashwright | Flashwright, warm session |
| --- | ---: | ---: | ---: |
| One TodoMVC test | 652 ms | 234 ms | 72 ms (9.1×) |
| TodoMVC suite, 1 worker | 3583 ms | 978 ms | 835 ms (4.3×) |
| TodoMVC suite, 4 workers | 1751 ms | 710 ms | 490 ms (3.6×) |
| SVGOMG suite, 1 worker | 1692 ms | 497 ms | 370 ms (4.6×) |
| SVGOMG suite, 4 workers | 1221 ms | 454 ms | 265 ms (4.6×) |
| Shop app, 1 worker | 6527 ms | 2946 ms | 2831 ms (2.3×) |
| Shop app, 4 workers | 2563 ms | 1182 ms | 988 ms (2.6×) |

<sub>Medians from alternating runs with a 1.5 s pause before each, like an agent that edits between runs; the session prepares the next run during that pause. [Run counts](benchmarks.md#how-many-runs). Reproduce with `BENCH_PAUSE=1500 node bench/run.mjs todomvc 4 9 stock,fork,fork:FLASHWRIGHT_SESSION=1`.</sub>

The session starts fresh runner and worker processes in advance for each run, so changed tests, configs and environment variables are picked up as usual. The first run with a new environment or terminal setting starts cold. The session can then prepare a matching runner for the next run. A run returns once its results are reported; its workers hand their browsers over afterwards, unless a worker fixture of the project still has to tear down.

- **When it is on:** by default, except when the `CI` environment variable is set, when a debugger is attached, with `PWDEBUG`, `--ui` or `--debug`, and on Windows. A CI job usually runs its tests once, so a session would only hold memory there. `FLASHWRIGHT_SESSION=0` turns it off and `FLASHWRIGHT_SESSION=1` turns it on in CI.
- **What it holds:** one session per project directory, until 5 minutes after its last run (`FLASHWRIGHT_SESSION_TIMEOUT=<seconds>` changes that) or until Flashwright is reinstalled. Only the three most recently requested environments stay ready, each for 5 minutes after its last run: an environment is the combination of environment variables, Node flags and terminal size, so a port that changes on every run doesn't pile up browsers. A fourth one replaces the least recently requested one without interrupting active runs. While it waits, each one keeps a runner and its workers with their browsers: about 0.4 GB after one-test runs and 1 GB after a 4-worker suite. The session also keeps up to eight spare browsers in total, besides those held by workers. Headed browsers are closed, not kept.

## Locator diagnostics

When an action or assertion waits for an element that never appears, its call log says which part of the locator stopped matching, whether a hidden element matches, and which similar elements exist:

```text
- waiting for getByRole('button', { name: 'Logout' })
  - no element matched
    - similar buttons: getByRole('button', { name: 'Log out' })
```

Suggestions cover roles, text, labels, placeholders, test IDs, `nth()` and chained locators. If nothing is close, the log points at iframes. Finding these suggestions takes at most 500 ms after the call has failed.

## Check the project setup

```bash
npx playwright doctor
npx playwright doctor --json
```

Doctor checks what a run needs without changing anything: Node, a single Playwright installation, a config that loads, tests for each project, browser executables and system libraries, and a display for headed projects. It also reports whether agent mode and the warm session are on. It exits with code 1 when a check finds something that would stop a run.

## Adaptive MCP settling

```bash
playwright mcp --adaptive-settle
```

Set this flag, or `timeouts.adaptiveSettle: true`, to return once the page settles instead of waiting a fixed 500 ms. In the measured API-save example, a click returns in 234 ms instead of 1014 ms.

## Page changes in MCP

```bash
playwright mcp --snapshot-mode=diff
```

By default (`full`), the answer to an action links to a snapshot of the whole page. `diff`, or `snapshot: { mode: 'diff' }` in the config, adds the lines that changed since the previous whole snapshot of that tab, each with the lines it is nested in. The link stays, and every element reference in the new snapshot works. The first snapshot of a tab has nothing to compare with. When the changes are longer than half of the page (and than 500 characters) or need more than 1000 changed lines, the answer says to read the snapshot instead.

Characters an agent reads when it opens every snapshot (`full`) or only those whose changes aren't listed (`diff`):

| Steps | `full` | `diff` |
| --- | ---: | ---: |
| Open the edit dialog on a page with 400 rows | 246,377 | 847 |
| Sign in, add two products to the cart, remove one | 23,182 | 10,564 |

An app that renders its whole list again gains nothing for that step, since every row gets a new reference. Comparing takes up to about 45 ms on such a page.
