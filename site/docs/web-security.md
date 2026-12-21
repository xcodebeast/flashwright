---
title: APIs without CORS headers
description: Test a front end against an API on another origin that does not send CORS headers.
---

```facts
Option: `webSecurity`
Default: `true`
Browsers: Chromium. Firefox and WebKit fail with an error
Set it in: config, project or the top of a file
```

In production, your front end and your API share an origin, or the API sends the right headers. In the test environment they often run on two ports, and the browser blocks every request:

```txt
Access to fetch at 'http://localhost:4000/api/products' from origin
'http://localhost:3000' has been blocked by CORS policy
```

If you can't change the API, turn the check off:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { webSecurity: false },
});
```

Chromium then allows requests between origins, and `http` content on `https` pages.

> Your tests can no longer notice a missing CORS header. If the API is on another origin in production too, keep at least one project with the default, so that a broken header still fails a test.
