---
title: Codemod for old calls
description: Rewrite selector calls like page.click() to locators, automatically and with a preview.
---

Older suites are full of calls like `page.click('.button')`. They still work, but Playwright discourages them, and in Flashwright your editor crosses them out as deprecated. You don't have to change them by hand:

```bash
npx playwright codemod
```

This only shows what would change:

```diff
- await page.fill('#name', 'Ada');
- await page.click('button');
- expect(await page.textContent('button')).toBe('Save');
+ await page.locator('#name').fill('Ada');
+ await page.locator('button').click();
+ expect(await page.locator('button').textContent()).toBe('Save');
```

If it looks right, apply it, to everything or to one folder:

```bash
npx playwright codemod tests/checkout --write
```

Only the calls change. The rest of the file keeps its formatting.

## When a selector matches more than one element

`page.click('button')` clicks the first button it finds. A locator is stricter: if there are two buttons, it fails and asks you which one you mean. That's usually a good thing to find out, but if you want the old behavior everywhere, add `--keep-first`:

```bash
npx playwright codemod --write --keep-first
```

```ts
await page.locator('button').first().click();
```

## What it leaves to you

Some calls can't be replaced without knowing what the test is waiting for. It lists them with their location:

```txt
2 calls to change by hand:
  tests/cart.spec.ts:4:9  'networkidle' is discouraged and may never settle: wait for the content with expect(locator) instead
  tests/helpers.ts:3:9  waitForTimeout makes tests slow and flaky: wait for what it stands for with expect(locator) or waitForResponse
```

See [calls that slow tests down](slow-calls.md) for what to write instead.
