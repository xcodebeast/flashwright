---
title: Calls that slow tests down
description: After each run you see which calls waste time or will make your tests flaky, and where they are.
---

```facts
Option: `reportDiscouragedCalls`
Default: `true`
Since: 1.64.1-flashwright.18
```

These calls work, so nobody notices them. Flashwright lists them after the run:

```txt
  Fixed waits took 1.0s in 2 calls. Wait for what the test needs instead, with expect() or a locator action:
    waitForTimeout() at tests/helpers.ts:3:14 (2 calls, 1.0s)
  'networkidle' waits for 500 ms without requests and never ends on pages that poll, in 1 call. Wait for the content instead:
    goto() at tests/cart.spec.ts:4:14
  isVisible() and isHidden() ignore their timeout and return at once, in 1 call. Use expect(locator).toBeVisible() or toBeHidden() to wait:
    isVisible() at tests/cart.spec.ts:7:42
```

Your tests still pass or fail as before. This is only a list, with the longest fixed waits first.

## Fixed waits

```diff
  await page.getByRole('button', { name: 'Save' }).click();
- await page.waitForTimeout(2000);
+ await expect(page.getByText('Saved')).toBeVisible();
```

A fixed wait is too long on a fast day and too short on a slow one. Wait for the thing you were giving time to.

## Waiting for network idle

```diff
- await page.goto('/dashboard', { waitUntil: 'networkidle' });
+ await page.goto('/dashboard');
+ await expect(page.getByRole('heading', { name: 'Revenue' })).toBeVisible();
```

`networkidle` always adds at least half a second. And the day someone adds a chat widget that polls, it never ends.

## Timeouts that do nothing

```diff
- expect(await page.getByText('Welcome').isVisible({ timeout: 5000 })).toBe(true);
+ await expect(page.getByText('Welcome')).toBeVisible({ timeout: 5000 });
```

`isVisible()` and `isHidden()` answer right away, whatever timeout you pass. A test that expects them to wait passes only when the page happens to be fast.

## Turn it off

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  reportDiscouragedCalls: false,
});
```

In [agent mode](agents.md), the same list is in the JSON summary as `discouragedCalls`. To replace old selector calls such as `page.click('.button')`, there's a [codemod](codemod.md).
