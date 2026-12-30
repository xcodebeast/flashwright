# Configuration

[Back to the README](../README.md)

## Speed options

The table lists each option's default and tradeoffs. Test-scoped `use` options can be changed per project, file or `describe` block; runner settings such as `testOrder` belong in the config. For the overview and implementation details, see [Performance](performance.md).

```ts
// playwright.config.ts: Playwright's behavior, for a suite that relies on it
export default defineConfig({
  testOrder: 'file',          // run tests in Playwright's order
  use: {
    waitForAnimations: true,  // wait for elements to stop moving before input
    failFastWhenIdle: false,  // let failing assertions wait out their timeout
  },
});

// a file or describe block that needs less
test.use({
  instantAnimations: true,                     // CSS and Web Animations end within a frame
  blockResources: ['image', 'font', 'media'],  // never load these
});
```

| Option | Default | What it does |
| --- | --- | --- |
| `waitForAnimations` | `false` | `true` makes pointer actions wait for the element to stop moving, like Playwright, for apps that ignore input while they animate or that scroll smoothly after a click. Electron windows keep Playwright's wait. |
| `failFastWhenIdle` | `true` | An assertion that hasn't passed fails once nothing can change the page before its timeout: no timer due, no request, socket, navigation, animation or worker, and no other call on the page. A test that changes the page from a timer in its own code while an assertion waits sets `false` (8 of Playwright's 2610 page tests do). |
| `isolation` | `'recycled'` | Each worker keeps one browser context and gives every test a new tab in it, reset between tests (on Firefox and WebKit, the same tab). `'strict'` gives every test a new context, like Playwright: slower, but nothing a reset could miss carries over. |
| [`reuseHttpCache`](#http-cache-reuse) | `false` | Keep Chromium's HTTP cache between tests in the same recycled context. A cached response can contain the previous user's data. |
| `testOrder` | `'longest-first'` | With several workers, the tests that took longest last time start first. `'file'` keeps Playwright's order. |
| `workersPerProcess` | `1` | Workers that share one worker process (`--workers-per-process`). Each worker runs one test at a time; the workers of a process share Node.js, the code it loaded and the browser, where each worker's tests get contexts of their own. With 4 workers on TodoMVC, `2` takes a run from 795 to 590 MB and `4` to 493 MB, and makes it 1.08× and 1.12× faster. Each worker keeps its own `process.env`; tests that run at the same time in one process share global variables, the process and the browser: a crash, `process.exit()` or `browser.close()` ends them all. |
| `instantAnimations` | `false` | The page's CSS transitions, CSS animations and Web Animations run 1000× faster, so fades and slides end at once (Chromium). On a page with a fading dialog: 2.3× faster than without. |
| `blockResources` | none | Requests for these types (`image`, `media`, `font`, `stylesheet`, `script`) fail before any route sees them. On a 24-image product page: 1.4× faster, 6.8× with `instantAnimations`. |
| [`networkThrottling`](#slow-networks) | none | Slow the pages' network down to `'slow-3g'`, `'fast-3g'` or `{ latency, downloadKbps, uploadKbps }`, to test loading states. Chromium only: other browsers fail with an error. |
| `locatorPolicy` | `'any'` | `'test-id'` lets only `getByTestId()` locators, and the methods that combine them, select elements; any other locator or selector fails right away. A test id is one attribute lookup, while role, label and text locators work out the role and text of the page's elements: on the 8,500 elements of the `inventory` benchmark, a named `getByRole()` takes 14 ms and a test id lookup 0.7 ms. |
| `webSecurity` | `true` | `false` launches Chromium without the same-origin policy and mixed-content blocking, for a front end whose API sends no CORS headers in tests. |
| `gpu` | `'auto'` outside CI on Linux with a GPU, else `'off'` | `'on'` renders headless Chromium's pages on the GPU, `'auto'` only the test files that, in an earlier run, spent at least a second and half a CPU core rendering on the CPU, and take no screenshots. `FLASHWRIGHT_GPU` overrides the default. On a dashboard with a WebGL chart behind blurred, animated cards: 3.1× faster with one worker, 6.8× with four (`on`). Pages without such graphics gain nothing, and each GPU browser shows its first page 50–200 ms later. Linux with a GPU driver that Chromium can use through Vulkan; elsewhere it changes nothing. |
| `preloadPages` | `false` | While a test runs, the next test's page loads in a second context, and that test's first `goto` returns at once. Until then the test sees a blank tab; any other call first, or another URL, gets a reset tab as without the option. Takes effect with one worker, or workers fewer than half the CPU cores. With one worker: TodoMVC 1.26×, a suite waiting on its API 1.40× faster. Not for tests that change the server from Node before their `goto` (the page loaded before that change) or watch the requests it receives (the next test's page loads meanwhile). |

Playwright's own options combine with these: `javaScriptEnabled: false`, `serviceWorkers: 'block'`, `bypassCSP`.

## Flashwright Browser

Headless tests on Chromium run in [Flashwright Browser](https://github.com/xcodebeast/flashwright-browser), a small headless browser with an engine of its own, forked from [Blood Browser](https://github.com/context-dot-dev/blood-browser). `npx playwright install` and `install chromium` download it for Linux and for Macs with Apple silicon (macOS 15 or newer). On other systems nothing changes.

Median wall-clock time of 5 runs on Linux (6 cores), both with Flashwright and without a warm session:

| App | Workers | Chromium | Flashwright Browser | Less time |
| --- | --- | --- | --- | --- |
| TodoMVC | 1 | 1052 ms | 1023 ms | 3% |
| TodoMVC | 4 | 855 ms | 547 ms | 36% |
| Shop | 1 | 3004 ms | 2766 ms | 8% |
| Shop | 4 | 1302 ms | 1045 ms | 20% |
| Inventory | 1 | 3254 ms | 2935 ms | 10% |
| Inventory | 4 | 1491 ms | 1011 ms | 32% |

These keep running in Chromium:

- Projects that set `channel`, `launchOptions.executablePath`, `headless: false`, `gpu: 'on'`, `chromiumSandbox` or `ignoreDefaultArgs`, or launch arguments that Flashwright Browser doesn't have.
- Test files that compare screenshots, with `toHaveScreenshot()` or `toMatchSnapshot()`, themselves or in a file they import. The two browsers draw a few pixels differently, so your baselines would stop matching.
- Test files that set [`reuseHttpCache`](#http-cache-reuse), because each tab of Flashwright Browser has an HTTP cache of its own.
- Browser profiles in a folder (`launchPersistentContext` with a path).
- Machines where only Chromium is installed; the run says so once. So do container images without time zone data (`tzdata`), and x64 processors without AVX2, without the message.

To choose for yourself:

```bash
FLASHWRIGHT_BROWSER=chromium npx playwright test   # every test in Chromium, as in Playwright
```

```ts
// one project or file in Chromium, the rest in Flashwright Browser
test.use({ channel: 'chromium-headless-shell' });
```

`channel: 'flashwright-browser'` asks for it by name, for example to keep separate screenshot baselines for it.

### What it can't do

It passes Playwright's page tests apart from a [short list](../tests/config/flashwrightBrowserFailures.txt). Use Chromium for tests that need one of these:

- playing audio or video
- the origin private file system (`navigator.storage.getDirectory()`) and local fonts
- pages that a service worker serves while offline
- heavy WebGL, such as 3D charts and maps: it draws them several times slower than Chromium, and cuts a single draw off after 350 ms. With [`gpu: 'auto'`](#speed-options), files that spend much time on it move to Chromium in the next run
- `navigator.userAgentData` and detailed resource timing

It reports itself as Chromium 151. It hasn't had a security audit, so use Chromium to open pages you don't trust.

It downloads from GitHub. `FLASHWRIGHT_BROWSER_DOWNLOAD_HOST` sets another address to download from; if the download fails while Chromium installs too, the tests run in Chromium.

## HTTP cache reuse

If every test downloads the same app bundle, enable this for a file or group that can safely use cached responses.

```ts
test.use({ reuseHttpCache: true });
```

You can also set `use: { reuseHttpCache: true }` in a project. Each worker starts cold, including replacement workers and the first worker of a new warm-session run. Tests can reuse responses only while they share the same recycled Chromium context. Changing the option starts a new context. With `preloadPages`, the two contexts have separate caches. Strict isolation, fresh contexts, explicit Playwright context reuse, Firefox and WebKit ignore the option.

On `archi`, the [16-test asset benchmark](../bench/README.md#asset-workload) downloaded six assets per test by default. With reuse on, each worker downloaded them once. With the server on the test machine, this barely changed run time. The savings grew when the server simulated a slower connection.

| Server | 1 worker | 4 workers |
| --- | ---: | ---: |
| Same machine | 2% longer | 3% shorter |
| Simulated remote, 30 ms round trip, 50 Mbps | 42% shorter | 45% shorter |
| Simulated remote, 80 ms round trip, 20 Mbps | 54% shorter | 58% shorter |

The table shows how enabling reuse changed median wall time over 15 alternating rounds. All workers shared the bandwidth limit. Every test still fetched its HTML and API response.

**Leave it off for tests that switch users.** Chromium can cache HTML and API responses as well as scripts, stylesheets, fonts and images. For example, if `/api/me` returns `Cache-Control: private, max-age=300`, a signed-out test can read the previous user's profile for five minutes. Cookies, local storage, Cache Storage and service workers still reset. The browser treats the HTTP cache as private to the context, which these tests share.

Chromium follows its usual caching rules, including `no-store`, revalidation and `Vary`. A cache hit can hide server changes, work offline or skip a server request. Network events, timings, transfer sizes, traces and HAR recordings can differ. Keep the default for tests that rely on fresh content or count requests. Routing and HAR replay still disable HTTP caching while interception is active.

Chromium also keeps CORS preflight results. A later cross-origin request can skip its `OPTIONS` request while an earlier permission is valid, even when the response uses `Cache-Control: no-store`. Leave reuse off for tests of CORS policies or preflight requests.

## Web security

For a test front end whose API sends no CORS headers, `webSecurity: false` launches Chromium without same-origin enforcement and mixed-content blocking. It defaults to `true`.

```ts
export default defineConfig({
  use: { webSecurity: false },
});
```

## Additions

### A web server per project

Each project can declare its own `webServer`, with the same options as the top-level setting:

```ts
export default defineConfig({
  projects: [{
    name: 'admin',
    webServer: {
      command: 'npm run start:admin',
      url: 'http://localhost:3001',
    },
    use: { baseURL: 'http://localhost:3001' },
  }],
});
```

The servers start before the project's first test and stop at the end of the run. They only start when the run includes that project's tests, so selecting another project does not start the admin server.

### Options for one test

Put `use` alongside `tag` and `annotation` in a test's options instead of creating a `describe` group just for that test:

```ts
test('fits a phone', {
  use: { viewport: { width: 390, height: 844 } },
}, async ({ page }) => {
  await page.goto('/');
});
```

`test.describe()` accepts `use` too. Like `test.use()` in a group, these options cannot configure worker fixtures such as `browserName`.

### Prune stale snapshots

```bash
npx playwright test --prune-snapshots
```

After a complete passing run, this deletes and lists snapshot files that no test used, including renamed or removed screenshots and snapshot folders for deleted test files.

Pruning requires the default snapshot layout or `__snapshots__/{testFilePath}/{arg}{ext}`. It refuses other templates, filtered or sharded runs, custom test selection, disabled snapshot comparisons and runs with `.only`. It keeps all snapshots belonging to a test file with a skipped test. Only files matching a project's snapshot path template for the current platform are eligible, so other platforms' baselines stay.

### Accept snapshots without a rerun

```bash
npx playwright accept-snapshots
```

This copies the actual snapshots from the previous run over the expected files, without re-running the tests with `--update-snapshots`. It uses each test's last attempt, so a retry that matched leaves nothing to accept. Use the command printed after a mismatch. It includes `--manifest` and `--run-id` so a later run cannot silently replace the chosen result. With multiple output directories, pass the manifest explicitly. For artifacts copied from CI, point `--manifest` at the copied `.last-run-snapshots.json`.

### Calls that slow tests down

After a run, the terminal reporters list calls that pass but cost time or break later, with the places that make them:

```txt
  Fixed waits took 6.1s in 4 calls. Wait for what the test needs instead, with expect() or a locator action:
    waitForTimeout() at tests/helpers.ts:3:18 (3 calls, 4.5s)
    waitForTimeout() at tests/cart.spec.ts:12:18 (1.6s)
  'networkidle' waits for 500 ms without requests and never ends on pages that poll, in 1 call. Wait for the content instead:
    goto() at tests/cart.spec.ts:5:18
```

They are `waitForTimeout()`, `waitUntil: 'networkidle'` on `goto()`, `reload()`, `goBack()`, `goForward()` and `setContent()`, `waitForLoadState('networkidle')`, and a `timeout` passed to `isVisible()` or `isHidden()`, which ignore it. Fixed waits show the time they asked for. Agent mode also writes them to `discouragedCalls` in its JSON summary. Set `reportDiscouragedCalls: false` in the config to turn the list off.

### Tests that almost failed

After a run, the terminal reporters list where tests that passed came close to failing:

```txt
  Almost timed out. Find out what is slow there, or allow more time:
    toBeVisible() at tests/cart.spec.ts:7:46 (took 4.8s of 5.0s)
    test at tests/checkout.spec.ts:3:5 (took 26.1s of 30.0s)
  Acted while the page's scripts were still loading, which an app that isn't listening yet misses. Wait for a sign that it's ready first:
    click() at tests/search.spec.ts:5:52
```

The first list has assertions, `expect.poll()`, `toPass()`, actions, navigations and whole tests that used at least 80% of a timeout of one second or more. A test's time is that of its body, hooks and test fixtures without a timeout of their own. `waitForEvent()` and the other `waitFor` methods that listen for events aren't covered.

The second has input sent before the document's `DOMContentLoaded` while the document or one of its scripts was still downloading: deferred and module scripts haven't all run then. The browser process already knows both, so nothing is added to the page. Setup that continues after `DOMContentLoaded` isn't detected.

Tests that failed are left out. Agent mode writes the list to `nearMisses` in its JSON summary, and `merge-reports` shows it, like the calls above, for all shards. Set `reportNearMisses: false` in the config to turn it off.

### Slow networks

`networkThrottling` slows the network of every page, popup, frame and worker of a context down, to test what your app shows while it loads:

```ts
test.use({ networkThrottling: 'slow-3g' });

test('shows a skeleton while products load', async ({ page }) => {
  await page.goto('/products');
  await expect(page.getByTestId('skeleton')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(20);
});
```

`'slow-3g'` and `'fast-3g'` are the connections of Chrome DevTools: 2 s latency and 400 kbps, and 562.5 ms, 1440 kbps down and 675 kbps up. For your own, pass any of `latency` in milliseconds, `downloadKbps` and `uploadKbps`. To load the page at full speed and slow down only the part under test, use the context method:

```ts
await page.goto('/products');
await context.setNetworkThrottling({ latency: 1000 });
await page.getByRole('button', { name: 'Load more' }).click();
await expect(page.getByRole('progressbar')).toBeVisible();
await context.setNetworkThrottling(null);
```

Only Chromium can do this. Firefox and WebKit fail with an error, so skip these tests there or set the option in a Chromium project. Responses from `route.fulfill()` and requests of the `request` fixture keep their speed.

### Shards that take equally long

Playwright gives every shard the same number of tests, so the shard with the slow ones keeps CI waiting. Flashwright splits them by how long they took. After merging the reports of a sharded run, `merge-reports` saves the durations to `test-durations.json` next to the config and shows how evenly the shards were loaded:

```txt
shard timing:
  1/3  4.1m   slowest
  2/3  2.0m   done 2.1m before the slowest
  3/3  1.9m   done 2.2m before the slowest
  evenly loaded shards would take about 2.7m instead of 4.1m
saved test durations to test-durations.json, restore it before the next run to balance its shards
```

When the file is there, `--shard` uses it. Without it, or when it knows none of the tests, the tests are split by their number as before. Files, and neighbouring files, stay together, so a shard doesn't load everything. Machines that haven't run the tests also use it to start the longest tests first.

All shards of a run must read the same file, or they would run some tests twice and others never. `merge-reports` compares them and fails when they differ. On GitHub Actions, one job picks the file for the whole run, so shards that are re-run later get the same one:

```yaml
jobs:
  durations:
    runs-on: ubuntu-latest
    steps:
      # Takes the latest durations and keeps them under this run's key.
      - uses: actions/cache@v6
        with:
          path: test-durations.json
          key: test-durations-plan-${{ github.run_id }}
          restore-keys: test-durations-result-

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

The first run finds no file and splits by number. Add `test-durations.json` to `.gitignore`. Set `testDurationsFile` in the config to keep it elsewhere, or to `null` to neither read nor write it. `PWTEST_SHARD_WEIGHTS` takes precedence over the durations.

## How the optimizations work

The implementation explanations have moved to [Performance](performance.md#implementation-details). That page also lists which optimisations are enabled by default, apply to local workflows, or need an explicit option.
