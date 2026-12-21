---
title: Waits and assertions
description: Flashwright reacts to the page instead of polling it, and stops waiting once it is clear that nothing will happen.
---

Playwright checks a condition, waits 20 to 500 ms, and checks again. Flashwright checks again as soon as the page changes. You don't have to do anything for that, and your timeouts stay the same.

```timeline
A button appears after 230 ms
Playwright | checks at 20, 70, 170 and 270 ms 270 | *click 40
Flashwright | sees the button appear 230 | *click 40
```

Two more defaults make waits shorter. Both have an option, because both can matter to some apps.

## Failing early on an idle page

```facts
Option: `failFastWhenIdle`
Default: `true` in the test runner, `false` in the library
Set it in: config, project, file or `describe` block
```

Say an assertion waits for a "Saved" message, but there's a bug and it never appears. Playwright waits for the full 5 seconds. Flashwright looks at the page: if there's no timer, request, animation, socket or worker left that could change anything before the timeout, the assertion fails right away.

```txt
Call log:
  - waiting for getByRole('button', { name: 'Logout' })
    - nothing can change the page before the timeout; failing early (failFastWhenIdle)
```

It can't see one thing: changes that come from your test itself.

```ts title="tests/live-updates.spec.ts"
import { test, expect } from '@playwright/test';

// The page is idle until this timer in Node.js fires.
test.use({ failFastWhenIdle: false });

test('shows a new message', async ({ page }) => {
  await page.goto('/inbox');
  setTimeout(() => page.evaluate(() => document.body.append('Hi!')), 1000);
  await expect(page.getByText('Hi!')).toBeVisible();
});
```

## Clicking without waiting for animations

```facts
Option: `waitForAnimations`
Default: `false`, and `true` in Electron windows
Set it in: config, project, file or `describe` block
```

Before a click, Playwright waits until the element has stopped moving. Flashwright clicks right away. It still checks that the element is visible and enabled, and that the click lands on it and not on something in front of it.

After a mouse wheel or a key that scrolls, like Page Down, the next click does wait, because the page may still be scrolling.

Turn the wait on if your app ignores input while it animates, or if a click starts a smooth scroll and the next click depends on where it ends:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { waitForAnimations: true },
});
```

If you'd rather have no animations to wait for at all, see [instant animations](loading-less.md#finish-animations-at-once).
