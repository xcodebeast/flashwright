# Quality-of-life features

[Back to the README](../README.md) · [Performance optimisations](performance.md)

Each item links to the instructions, examples and limitations for that feature.

- **[Turn tests into narrated videos](videos.md#record-a-test-run).** `--video` produces a video with test titles, action captions, results, a moving cursor and a camera that follows the action. Each test also gets a clip.
- **[Make demos from the same tests](videos.md#make-a-demo).** `--demo` keeps the page and narration without test names or results. Failed tests are omitted.
- **[Write your own narration](videos.md#write-narration).** Add `narrate()` calls to explain the flow. They do nothing during normal runs, and tests without them still get automatic action captions.
- **[Use a local or custom voice](videos.md#choose-a-voice).** Use your system's voice, install Kokoro, or supply a voice function. Generated speech is cached between runs.
- **[Get useful locator failures](agents.md#locator-diagnostics).** See which part of a locator stopped matching, whether a hidden element matches, and similar elements as locators to copy.
- **[Check the setup with doctor](agents.md#check-the-project-setup).** Check Node, duplicate installations, configs, test discovery, browsers, libraries and display availability. `--json` exposes the checks to scripts.
- **[Keep agent output small](agents.md#agent-mode).** Agent mode hides passing tests, prints shared errors once and lists every affected test with its location.
- **[Read a structured test summary](agents.md#structured-test-summary).** Get outcomes, counts, failure locations, errors, attachment paths and rerun commands in `test-results/summary.json`.
- **[Run affected tests when you save](agents.md#watch-mode).** Use `--watch` directly in the terminal, including tests affected by changes to imports, and change filters or rerun failures interactively.
- **[Reuse Chromium's HTTP cache](configuration.md#http-cache-reuse).** Set `use: { reuseHttpCache: true }` to avoid downloading the same app bundle in every test. Keep it off when switching users because cached pages and API responses can contain personal data.
- **[Give each project its own server](configuration.md#a-web-server-per-project).** Start only the servers needed by the selected projects and stop them when the run finishes.
- **[Set options on individual tests](configuration.md#options-for-one-test).** Put `use` directly on a test or `describe` block instead of adding a group for one test's options.
- **[Remove stale snapshots](configuration.md#prune-stale-snapshots).** Prune unused files after a complete passing run, with safeguards for skipped tests, filters and other platforms.
- **[Accept snapshots without another run](configuration.md#accept-snapshots-without-a-rerun).** Update baselines from the last run's actual files, including results copied from CI.
- **[Test on a slow network](configuration.md#slow-networks).** `networkThrottling: 'slow-3g'` or `context.setNetworkThrottling()` slows the pages' network down, to test loading states (Chromium).
- **[Split shards by time](configuration.md#shards-that-take-equally-long).** `merge-reports` saves how long the tests took and shows how evenly the shards were loaded. The next `--shard` runs use it to finish at about the same time.
- **[See the waits that slow tests down](configuration.md#calls-that-slow-tests-down).** After each run, fixed waits, waits for network idle and ignored timeouts are listed with their locations, and fixed waits with the time they took.
- **[See tests that almost failed](configuration.md#tests-that-almost-failed).** After each run, assertions, actions and tests that needed most of their timeout are listed, and actions on a page that was still loading its scripts.
- **[Show agents only what changed](agents.md#page-changes-in-mcp).** `playwright mcp --snapshot-mode=diff` lists what an action changed on the page, so an agent doesn't read all of it again.
- **See discouraged APIs in your editor.** Deprecated type annotations flag legacy methods while keeping them working.
- **Migrate old calls with a codemod.** `npx playwright codemod` previews selector-to-locator changes, applies them with `--write`, and lists the calls to change by hand. `--keep-first` preserves first-match behaviour.
- **Run TypeScript on Bun.** Run TypeScript configs and tests with `bunx --bun playwright test`.
- **[Handle test APIs without CORS headers](configuration.md#web-security).** Disable Chromium's same-origin enforcement and mixed-content blocking for that test environment with `webSecurity: false`.
