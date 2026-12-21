---
title: Differences from Playwright
description: The API is the same, but a few defaults trade a little of Playwright's caution for speed. Here is each one, when it matters, and how to turn it off.
---

Most suites run without any change. If a test passes on Playwright and fails here, one of these is the likely reason.

| What's different | When you'd notice | Get Playwright's behavior back |
| --- | --- | --- |
| Tests share a browser context that is reset in between | A test depends on something the reset doesn't cover, or on tab history in Firefox and WebKit | `isolation: 'strict'` |
| Clicks don't wait for elements to stop moving | Your app ignores input while it animates, or a click starts a smooth scroll | `waitForAnimations: true` |
| Assertions fail early on a page where nothing can change | The test itself changes the page later, from a timer in Node.js | `failFastWhenIdle: false` |
| The longest tests start first | Tests depend on what ran before them in the same worker | `testOrder: 'file'` |
| A session keeps browsers open after a local run | You count processes or memory on your machine | `FLASHWRIGHT_SESSION=0` |
| Screenshot files are 1.6 to 1.9 times larger, with the same pixels | You store a lot of them | No option. `toHaveScreenshot()` baselines are unchanged |

## All of them at once

To compare a run with Playwright's behavior, turn everything off together:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testOrder: 'file',
  use: {
    isolation: 'strict',
    waitForAnimations: true,
    failFastWhenIdle: false,
  },
});
```

If the failing test passes with this config, remove the lines one by one to find the one it needs. Then set only that one, and only where it's needed:

```ts title="tests/drawer.spec.ts"
import { test } from '@playwright/test';

// The drawer ignores clicks until it has finished sliding in.
test.use({ waitForAnimations: true });
```

The options under `use` also work in a project and in `test.use()`. `isolation` has to be at the top of a file, not inside a `describe` block. `testOrder` belongs in the config.

## How compatibility is checked

Playwright's own test suites run against Flashwright, and the results are compared with the original on the same machine. The [compatibility table](https://github.com/xcodebeast/flashwright#compatibility) has the numbers for each suite. If you find a difference that isn't on this page, please [open an issue](https://github.com/xcodebeast/flashwright/issues).
