---
title: Options for one test
description: Give a single test its own viewport, locale or storage state, without wrapping it in a describe block.
---

```facts
Where: the details object of `test()` and `test.describe()`
Accepts: the same options as `test.use()`
```

In Playwright, `test.use()` applies to a whole file or `describe` block. For one test that needs a phone-sized window, you'd write a block just for that. Here you put `use` on the test, next to `tag` and `annotation`:

```ts title="tests/home.spec.ts"
import { test, expect } from '@playwright/test';

test('shows the full menu', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation')).toBeVisible();
});

test('folds the menu on a phone', {
  use: { viewport: { width: 390, height: 844 } },
}, async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible();
});
```

It works on groups too:

```ts
test.describe('in German', { use: { locale: 'de-DE' } }, () => {
  test('formats prices', async ({ page }) => {
    await page.goto('/pricing');
    await expect(page.getByTestId('price')).toHaveText('9,99 €');
  });
});
```

As with `test.use()` inside a group, you can't change options that belong to the worker, like `browserName`. Those need a project.
