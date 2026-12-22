---
title: All options
description: Every option, flag and environment variable that Flashwright adds, with its default.
---

Everything here is optional. Playwright's own options work as documented on [playwright.dev](https://playwright.dev/docs/test-configuration).

## In the config

These go at the top level of `playwright.config.ts`.

| Option | Default | What it does |
| --- | --- | --- |
| `testOrder` | `'longest-first'` | [Which tests start first](scheduling.md#longest-tests-first) |
| `workersPerProcess` | `1` | [Workers that share a process](scheduling.md#several-workers-in-one-process) |
| `testDurationsFile` | `'test-durations.json'` | [Balance shards by time](sharding.md) |
| `reportDiscouragedCalls` | `true` | [List calls that slow tests down](slow-calls.md) |
| `reportNearMisses` | `true` | [List tests that almost failed](near-misses.md) |
| `narratedVideo` | `mode: 'off'` | [Narrated videos](videos.md#settings) |
| `agentMode` | detected | [Short output for coding agents](agents.md#agent-mode) |
| `projects[].webServer` | none | [A server for one project](web-servers.md) |

## In `use`

These work in the config, in a project, and in `test.use()`. Most also work in the [`use` of a single test](test-options.md). `isolation`, `preloadPages`, `webSecurity` and `gpu` belong to the worker: set them at the top of a file, not in a `describe` block or a single test.

| Option | Default | What it does |
| --- | --- | --- |
| `isolation` | `'recycled'` | [How tests are kept apart](isolation.md) |
| `failFastWhenIdle` | `true` | [Fail early when nothing can change](waiting.md#failing-early-on-an-idle-page) |
| `waitForAnimations` | `false` | [Wait for elements to stop moving](waiting.md#clicking-without-waiting-for-animations) |
| `blockResources` | none | [Don't load images, fonts or other files](loading-less.md#block-images-fonts-and-other-files) |
| `instantAnimations` | `false` | [Finish animations at once](loading-less.md#finish-animations-at-once) |
| `reuseHttpCache` | `false` | [Keep the HTTP cache between tests](loading-less.md#keep-the-http-cache-between-tests) |
| `preloadPages` | `false` | [Load the next test's page early](loading-less.md#load-the-next-page-early) |
| `networkThrottling` | none | [Slow the network down](slow-networks.md) |
| `locatorPolicy` | `'any'` | [Allow only test IDs](locator-policy.md) |
| `webSecurity` | `true` | [Turn off CORS checks](web-security.md) |
| `gpu` | `'auto'` or `'off'` | [Draw pages on the GPU](gpu.md) |

## On the command line

| Command | What it does |
| --- | --- |
| `npx playwright test --watch` | [Run affected tests when you save](watch.md) |
| `npx playwright test --video` | [Make a narrated video](videos.md) |
| `npx playwright test --demo` | [Make a video without test names and results](videos.md#video-or-demo) |
| `npx playwright test --prune-snapshots` | [Delete snapshots no test uses](snapshots.md#delete-snapshots-no-test-uses) |
| `npx playwright test --test-order=file` | [Keep Playwright's test order](scheduling.md#longest-tests-first) |
| `npx playwright test --workers-per-process=2` | [Share processes between workers](scheduling.md#several-workers-in-one-process) |
| `npx playwright accept-snapshots` | [Accept the last run's snapshots](snapshots.md#accept-changes-without-a-rerun) |
| `npx playwright codemod` | [Rewrite old calls to locators](codemod.md) |
| `npx playwright doctor` | [Check your setup](doctor.md) |
| `npx playwright install-voice` | [Download a natural voice](videos.md#choose-a-voice) |
| `npx playwright mcp --adaptive-settle` | [Answer as soon as the page is quiet](agents.md#a-faster-mcp-server) |
| `npx playwright mcp --snapshot-mode=diff` | [Show agents only what changed](agents.md#read-only-what-changed) |

## Environment variables

| Variable | What it does |
| --- | --- |
| `FLASHWRIGHT_SESSION` | `0` turns the [warm session](warm-session.md) off, `1` turns it on, also on CI |
| `FLASHWRIGHT_SESSION_TIMEOUT` | Seconds until an unused session ends, 300 by default |
| `FLASHWRIGHT_ISOLATION` | `strict` gives [every test a new context](isolation.md#use-a-new-context-for-every-test) |
| `FLASHWRIGHT_AGENT_MODE` | `1` or `0` turns [agent mode](agents.md#agent-mode) on or off |
| `FLASHWRIGHT_GPU` | Overrides the default of [`gpu`](gpu.md) |
| `FLASHWRIGHT_VOICE_CACHE` | Folder for generated speech, useful to keep between CI runs |
| `FLASHWRIGHT_CDP_JSON` | `1` talks to Chromium in JSON instead of its binary format, to debug the protocol |

## On Bun

You can run TypeScript configs and tests on Bun instead of Node.js:

```bash
bunx --bun playwright test
```
