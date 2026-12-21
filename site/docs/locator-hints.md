---
title: Locator hints
description: When an element is not found, the error tells you what the page has instead.
---

A test looks for a button called "Logout". Someone renamed it to "Log out". Playwright tells you that the element wasn't found, and then you open a trace to see why. Flashwright adds the answer to the error:

```txt
Error: expect(locator).toBeVisible() failed

Locator: getByRole('button', { name: 'Logout' })
Expected: visible
Error: element(s) not found

Call log:
  - waiting for getByRole('button', { name: 'Logout' })
    - no element matched
      - similar buttons: getByRole('button', { name: 'Log out' })
```

The suggestion is a locator you can copy into the test. There's nothing to turn on, and it works for actions as well as assertions.

## What it can tell you

- **Which part stopped matching.** For a chain like `getByTestId('cart').getByRole('button')`, it says whether the cart is missing or the button in it.
- **That the element is there, but hidden.**
- **What's similar.** It looks at roles, text, labels, placeholders and test IDs, and at the position for `nth()`.
- **That the page has iframes**, if nothing else comes close. The element may be in one of them, and then you need `page.frameLocator()`.

It only looks after the call has failed, for at most half a second, so passing tests aren't slowed down.
