---
title: Recycled contexts
description: Every test gets a clean browser context without paying for a new one: the worker keeps its context, resets it, and opens a new tab.
---

```facts
Option: `isolation`
Default: `'recycled'`
Browsers: Chromium, Firefox and WebKit
Set it in: config, project or the top of a file
```

A new browser context starts cold. Your app's JavaScript has to be compiled again for each test, and in many suites that takes longer than the test itself. So Flashwright keeps one context per worker. Between two tests it closes the old tab, resets everything a test can change, and opens a new tab.

```timeline
A new context for each test
Playwright | setup 3 | load app 5 | *test 1 2 | setup 3 | load app 5 | *test 2 2
A reset context for each test
Flashwright | setup 3 | load app 5 | *test 1 2 | reset, load 4 | *test 2 2
```

The bars show the idea, they're not to scale. The [benchmarks](/#benchmarks) have measured times.

## What is reset

- Cookies, permissions, and the options you set on the context
- Storage of every site the test visited: local and session storage, IndexedDB, Cache Storage and service workers
- The HTTP cache, unless you [keep it](loading-less.md#keep-the-http-cache-between-tests)
- Routes, init scripts, bindings, downloads and the clock

If your project sets a `storageState`, it's applied again for each test, so signed-in tests start signed in. The previous test's pages are stopped before anything is cleared, and its requests are cancelled, so a late script or response can't write into the next test.

Firefox and WebKit reuse the tab as well. It goes back to a blank page between tests, but it keeps its history, so `page.goBack()` can reach a page of an earlier test.

## Use a new context for every test

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { isolation: 'strict' },
});
```

Or for a single run, without touching the config:

```bash
FLASHWRIGHT_ISOLATION=strict npx playwright test
```

It's slower, but nothing carries over, not even a crashed or busy page. It's also a quick way to find out if a flaky test depends on the one before it.

Tests that debug, connect to a remote browser, or record video only on some attempts always get a new context.
