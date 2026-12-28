# Benchmarks

Complete `test` command runs, stock Playwright vs this checkout, alternating between them on the same machine.

## Setup

```bash
bun ci && bun run build                     # this checkout, the "fork" engine
bun run playwright install chromium
mkdir -p workbench/pw-stock
(
  cd workbench/pw-stock || exit 1
  npm init -y && npm i --save-exact @playwright/test@1.64.1 && npx playwright install chromium
)
```

## Run

```bash
node bench/run.mjs todomvc 1 15 stock,fork   # one scenario: <scenario> <workers> <iterations> <engines>
node bench/matrix.mjs 15                     # every scenario with 1 and 4 workers
```

The default comparison includes each package's own Chromium build. To isolate the framework, repeat with the same installed headless shell for both engines.

```bash
BENCH_CHROMIUM_EXECUTABLE=/absolute/path/to/chrome-headless-shell node bench/matrix.mjs 15
```

Each matrix writes raw samples, settings, browser revisions, machine details and the commit to a unique directory under `workbench/`. Only a complete default matrix replaces `workbench/matrix-latest.json`. Keep the exact result used for publication. Pass that file to `node bench/media/chart.mjs <matrix.json>` to generate the chart and the corresponding Markdown rows. Compare the same checkout on an idle host before updating public numbers.

Scenarios: `todomvc` and `svgomg` (Playwright's example suites, in `apps/`), `shop` (a single-page app with a sign-in setup project and 40 ms API latency), `inventory` (an admin page of about 8,500 elements whose 19 tests find elements by role, label and text) and `workload:<name>` (15 tests that each exercise one thing; see `workloads/server.mjs`; `workload:graphics` is 4 files on a page with a WebGL chart and blurred, animated cards and 4 files of plain clicks, 4 tests each, for the `gpu` option).

### Chained locators

`node bench/run.mjs workload:editable-grid 1 5 stock,fork` runs 15 tests on a 400-row table. Each test checks the quantity and price fields and the Edit buttons by chaining label and role locators from all rows.

### Network metadata

`workload:network` makes 200 uncached local requests per test across 15 tests. The page reads and checks every response body. The test does not subscribe to network events or inspect headers. This isolates the common case where the runner tracks requests for possible later inspection.

```bash
BASE_DIR=/path/to/built/main node bench/run.mjs workload:network 1 7 base,fork
```

### Screenshot masks

Each workload runs 15 tests and saves one PNG per test. `workload:capture` captures the dashboard without masks. `workload:masks` masks the changing metrics in each of its 16 cards using separate locators. `workload:mask-grid` uses a separate ID locator for each of 200 squares. The two masked workloads are opt-in.

```bash
node bench/matrix.mjs 5 1 workload:capture,workload:masks,workload:mask-grid
```

### Asset workload

`workload:assets` runs a TypeScript playground in 4 files of 4 tests each. The server minifies and gzips the installed TypeScript compiler before the runs start (about 1 MB compressed). Each test compiles an example from the API and checks that both fonts and images loaded. The compiler, stylesheet, two fonts and two images have immutable URLs. The HTML and API use `no-store`.

```bash
node bench/run.mjs workload:assets 1 15 stock,fork
node bench/matrix.mjs 15 1,4 workload:assets
```

Each `run.mjs` result line reports server requests for HTML, API and assets, plus asset and total response body bytes after compression, excluding headers. Expect 16 HTML and 16 API requests per full run, with 96 asset requests for cold caches or 6 per worker with full reuse. The default matrix stays unchanged.

To simulate a remote server for `workload:assets`, set `BENCH_ASSET_NETWORK=remote` on the benchmark command. The server waits 30 ms before sending the headers of each response, including HTML and API requests. All sockets and workers share a 50 Mbps downstream link. The server sends compressed response bodies in chunks of up to 16 KiB. This models a shared download limit and round-trip latency, without DNS, TLS or packet loss. Leave the variable unset for the usual unthrottled local server.

```bash
BENCH_ASSET_NETWORK=remote node bench/run.mjs workload:assets 1 15 stock,fork,fork:USE_reuseHttpCache=true
BENCH_ASSET_NETWORK=remote BENCH_ASSET_RTT_MS=80 BENCH_ASSET_MBPS=20 node bench/run.mjs workload:assets 4 15 stock,fork,fork:USE_reuseHttpCache=true
```

### Engine options

An engine can carry environment variables and options: `fork:USE_failFastWhenIdle=false` sets a test option, `fork:CONFIG_testOrder="file"` a config property, `fork:NAME=value` anything else (values cannot contain commas). `BENCH_ARGS` adds arguments to the test command, for example a single test file. `BASE_DIR=<checkout>` adds the engine `base`, the fork as built in another checkout, to compare two builds: `git worktree add workbench/fork-base <commit>`, copy `node_modules` into it, `bun run build` there, then `BASE_DIR=workbench/fork-base node bench/run.mjs todomvc 1 9 base,fork`. Missing reports, incomplete runs and unexpected outcomes stop the comparison. The broken workload requires five intentional assertion failures. Use the entire file for that workload.

The warm session is off unless an engine turns it on (`fork:FLASHWRIGHT_SESSION=1`): it keeps working after a run, which would slow down the next engine's run. `BENCH_PAUSE=<ms>` waits before each run, untimed, like an agent editing between runs. Measure the warm session with it, since its next runner gets ready after the previous run: `BENCH_PAUSE=1500 BENCH_ARGS=tests/adding-todos/should-add-single-todo.spec.ts node bench/run.mjs todomvc 1 15 stock,fork,fork:FLASHWRIGHT_SESSION=1`.

## Media

- `media/chart.mjs` draws `docs/media/benchmarks.svg` from the last matrix run.
- `media/race.mjs` renders the side-by-side video: record runs with `BENCH_TIMELINE=workbench/race-timeline node bench/run.mjs todomvc 1 7 stock,fork`, then `node bench/media/race.mjs`.

## Profiling

`STEPS=1` writes per-step timings next to the run (`step-reporter.cjs`, `worker-timeline.cjs`), `BENCH_CPU=1` and `BENCH_PROCCPU=1` report CPU time (`BENCH_PROCCPU=system` also counts a warm session's processes), and `trace.mjs`, `proto-timeline.py` and `cpuprofile.py` help read protocol traces and CPU profiles.

`BENCH_PROCCPU=threads` breaks CPU time down by thread. `BENCH_CHROME_TRACE=<dir>` records a Chromium trace of each worker's browser (`BENCH_CHROME_TRACE_CATEGORIES` picks the categories), and `python3 bench/chrome-trace.py <dir>` attributes its thread time to DevTools commands, mojo interfaces and posted tasks, or with `--self` to event names. Tracing slows Chromium down several times: compare shares, and take absolute CPU from `BENCH_PROCCPU=threads`. `EXTRA_ARGS` adds browser arguments, also per engine variant: `fork,fork:EXTRA_ARGS=--single-process`.
