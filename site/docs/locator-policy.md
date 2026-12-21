---
title: Test IDs only
description: If your team has agreed to select elements by test ID, let the test runner enforce it.
---

```facts
Option: `locatorPolicy`
Default: `'any'`
Browsers: Chromium, Firefox and WebKit
```

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { locatorPolicy: 'test-id' },
});
```

With `'test-id'`, only `getByTestId()` can select elements. Any other locator, like `getByRole()`, `getByText()` or a CSS selector, fails right away, so it doesn't slip through a review.

You can still combine test IDs, and assert whatever you like about the elements:

```ts
const row = page.getByTestId('invoice').filter({ has: page.getByTestId('overdue') });
await row.first().getByTestId('send-reminder').click();
await expect(row.first()).toContainText('Reminder sent');
```

`hasText` isn't allowed, because it selects by text.

## Should you use it?

Only if your team already works this way. Role locators check that your app can be used with a screen reader, and you give that up. What you get is speed on very large pages: finding a test ID means looking up one attribute, while a role locator has to work out the role and name of the elements. On a page with 8,500 elements that's 0.7 ms instead of 14 ms for each lookup. On an ordinary page you won't notice.
