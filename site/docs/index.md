---
title: Get started
description: Flashwright is Playwright with less waiting. Swap one package, keep your tests, and run them the same way.
---

Flashwright is a fork of Playwright 1.64.1. It has the same API, the same test runner and the same `npx playwright test`, and it runs Playwright's own browser builds. The difference is that it spends less time on everything around your tests: starting browsers, setting up contexts, and waiting between checks.

These docs cover only what Flashwright adds or changes. For everything else, [Playwright's documentation](https://playwright.dev/docs/intro) applies as it is.

## Install

You install Flashwright under Playwright's package name, so imports, configs and commands don't change:

```bash
npm i -D @playwright/test@npm:flashwright-test
npx playwright install chromium
npx playwright test
```

You need Node.js 22.18 or newer. In Docker, use the `mcr.microsoft.com/playwright:v1.65.1-noble` image, which has the matching browsers.

If you use the library without the test runner, replace that package instead:

```bash
npm i playwright@npm:flashwright
```

## Check that it works

```bash
npx playwright doctor
```

[Doctor](doctor.md) checks Node, the installed packages, your config, your test files and the browsers, and tells you what to fix if something's missing.

## What you get without changing anything

- **Tests share a warm browser context.** Every test still gets a new tab with clean storage, but the browser doesn't start from zero. [How that works](isolation.md).
- **Waits end when the page is ready**, not at the next check on a timer. [Waits and assertions](waiting.md).
- **The longest tests start first**, so one slow test doesn't run alone at the end. [Test order and workers](scheduling.md).
- **The next run is already warm** on your own machine: re-running one test took 72 ms instead of 652 ms in our benchmark. [Warm session](warm-session.md).
- **Failures say what the page has instead** of the element you asked for. [Locator hints](locator-hints.md).

## What to try next

- Your CI uses shards? Make them [take equally long](sharding.md).
- Your app downloads the same images and fonts in every test? [Load less](loading-less.md).
- You want to show a feature to someone? [Turn the test into a narrated video](videos.md).
- Coding agents run your tests? They get [short output and a JSON summary](agents.md).

A few defaults behave differently from Playwright. They're all on [one page](differences.md), each with the option that turns it off.

## Go back to Playwright

```bash
npm i -D @playwright/test@1.64.1
```

If you set any of Flashwright's own options, remove them from your config too. Nothing else refers to it.
