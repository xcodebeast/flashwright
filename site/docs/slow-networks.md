---
title: Slow networks
description: Test your loading states on a connection that is slow every time.
---

```facts
Option: `networkThrottling`
Method: `context.setNetworkThrottling()`
Browsers: Chromium. Firefox and WebKit fail with an error
Since: 1.64.1-flashwright.18
```

On your machine, the skeleton is gone before the test can see it. Slow the network down, and there's time to check what your users see on a train:

```ts title="tests/products.spec.ts"
import { test, expect } from '@playwright/test';

test.use({ networkThrottling: 'slow-3g' });

test('shows a skeleton while products load', async ({ page }) => {
  await page.goto('/products');
  await expect(page.getByTestId('skeleton')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(20);
});
```

## Choose a connection

| Value | Latency | Download | Upload |
| --- | --- | --- | --- |
| `'slow-3g'` | 2000 ms | 400 kbps | 400 kbps |
| `'fast-3g'` | 562.5 ms | 1440 kbps | 675 kbps |

These are the connections of the same name in Chrome DevTools. You can also describe your own, and leave out what shouldn't be limited:

```ts
test.use({ networkThrottling: { latency: 300, downloadKbps: 5000 } });
```

## Slow down only one step

With `'slow-3g'`, everything is slow, including the parts you aren't testing. It's usually better to load the page at full speed and slow the network down just before the interesting part:

```ts
test('shows progress while loading more', async ({ page, context }) => {
  await page.goto('/products');

  await context.setNetworkThrottling({ latency: 1000 });
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();

  await context.setNetworkThrottling(null);
  await expect(page.getByRole('listitem')).toHaveCount(40);
});
```

The change applies to every page, popup, frame and worker of the context, for requests that start after it. The next test starts at its normal speed again.

## Good to know

- Responses from `route.fulfill()` aren't slowed down, because they never use the network. Neither are requests you make with the `request` fixture.
- To cut the connection completely, use Playwright's `context.setOffline(true)`.
- Firefox and WebKit have no such setting. Rather than let your test pass without having tested anything, they fail with an error. Skip these tests there:

```ts
test.skip(({ browserName }) => browserName !== 'chromium', 'needs network throttling');
```
