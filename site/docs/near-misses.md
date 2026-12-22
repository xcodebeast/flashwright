---
title: Tests that almost failed
description: After each run you see which tests passed with little time left, or acted on a page before it was ready.
---

```facts
Option: `reportNearMisses`
Default: `true`
Since: 1.64.1-flashwright.19
```

A test that needed 4.8 of its 5 seconds passes today and fails on a busy CI machine tomorrow. Flashwright lists these while the tests are still green:

```txt
  Almost timed out. Find out what is slow there, or allow more time:
    toBeVisible() at tests/cart.spec.ts:7:46 (took 4.8s of 5.0s)
    test at tests/checkout.spec.ts:3:5 (took 26.1s of 30.0s)
  Acted while the page's scripts were still loading, which an app that isn't listening yet misses. Wait for a sign that it's ready first:
    click() at tests/search.spec.ts:5:52
```

This is only a list: no test passes or fails because of it. Tests that failed aren't in it, since they already have an error to look at.

## Almost timed out

An assertion, an action or a whole test is listed when it used at least 80% of its timeout. Timeouts shorter than a second don't count, because those are usually short on purpose.

Look for what was slow before you raise the timeout. If the time is right and the app just needs it, allow more in that one place:

```ts
await expect(page.getByText('Report ready')).toBeVisible({ timeout: 15_000 });
```

## Acted too early

The browser can show a button before the script that handles it has run. A click in that moment does nothing, and the test only passes when the script wins the race. It happens most after a click that opens a new page:

```ts
await page.getByRole('link', { name: 'Search' }).click();
await page.getByRole('textbox').fill('shoes'); // the new page may still be loading
```

Wait for something that only shows once the app is running:

```diff
  await page.getByRole('link', { name: 'Search' }).click();
+ await expect(page.getByRole('button', { name: 'Search' })).toBeEnabled();
  await page.getByRole('textbox').fill('shoes');
```

For this to work, the app has to keep the button disabled until it's ready. People with a slow connection will thank you too.

Flashwright knows about scripts that load with the page. It can't see an app that keeps setting itself up after that, so a test that isn't listed can still act too early.

## On CI

If you split tests [between machines](sharding.md), `merge-reports` lists the near misses of all of them.

## Turn it off

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  reportNearMisses: false,
});
```

In [agent mode](agents.md), the same list is in the JSON summary as `nearMisses`.
