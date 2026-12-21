---
title: Load less in each test
description: Four options for tests that download, animate or wait for more than they need.
---

All four are off by default, because each one changes what a test sees. You can set them for the whole config, a project or a file, and all but `preloadPages` for a `describe` block too.

## Block images, fonts and other files

```facts
Option: `blockResources`
Values: any of `'image'`, `'media'`, `'font'`, `'stylesheet'` and `'script'`
Browsers: Chromium, Firefox and WebKit
```

A test of the checkout flow doesn't care what the product photos look like:

```ts title="tests/checkout.spec.ts"
import { test } from '@playwright/test';

test.use({ blockResources: ['image', 'media', 'font'] });
```

The requests fail before any route sees them, and in Chromium the other requests aren't slowed down, which a `page.route()` handler for everything would do. On a product page with 24 images, the test ran 1.4 times faster.

Don't use it for visual comparisons, or if your app only shows a page once its images have loaded.

## Finish animations at once

```facts
Option: `instantAnimations`
Browsers: Chromium, ignored elsewhere
```

```ts
test.use({ instantAnimations: true });
```

CSS transitions, CSS animations and Web Animations run a thousand times faster. They still happen and still fire their events, so code that waits for `transitionend` keeps working. A page with a fading dialog ran 2.3 times faster. Animations made with JavaScript timers aren't affected.

## Keep the HTTP cache between tests

```facts
Option: `reuseHttpCache`
Browsers: Chromium, ignored elsewhere
```

Normally the cache is cleared between tests, so each one downloads your app's bundle again. If your test server is on another machine, that adds up:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { reuseHttpCache: true },
});
```

| Test server | Run time with 4 workers |
| --- | --- |
| On the same machine | 3% shorter |
| 30 ms away, 50 Mbps | 45% shorter |
| 80 ms away, 20 Mbps | 58% shorter |

> **Don't turn this on for tests that switch users.** The cache also holds pages and API responses. If `/api/me` may be cached for five minutes, the next test can get the previous user's profile, even though its cookies are gone. It can also hide server changes and skip CORS preflight requests.

## Load the next page early

```facts
Option: `preloadPages`
Works with: one worker, or fewer workers than half your CPU cores
```

While one test runs, Flashwright opens the page that the next test will go to. When that test calls `page.goto()`, the page is already there.

```timeline
Default
Tests | *test 1 4 | load 3 | *test 2 4 | load 3 | *test 3 4
preloadPages: true
Tests | *test 1 4 | *test 2 4 | *test 3 4
In advance | load 3 | ~ 1 | load 3
```

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  workers: 1,
  use: { preloadPages: true },
});
```

A suite that waits for its API ran 1.4 times faster this way. Don't use it if your tests change data on the server before their first `goto`, because the page may load before that change. The same goes for tests that count the requests a server receives.
