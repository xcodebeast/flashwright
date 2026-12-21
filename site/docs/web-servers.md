---
title: A server for each project
description: Start only the servers that the tests you run actually need.
---

```facts
Option: `webServer` in a project
Accepts: the same settings as the top-level `webServer`, or a list of them
```

In a repository with several apps, Playwright's top-level `webServer` starts all their servers, even if you only run the tests of one. Put the server in the project that needs it instead:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  projects: [
    {
      name: 'shop',
      testDir: 'tests/shop',
      use: { baseURL: 'http://localhost:3000' },
      webServer: { command: 'npm run start:shop', url: 'http://localhost:3000' },
    },
    {
      name: 'admin',
      testDir: 'tests/admin',
      use: { baseURL: 'http://localhost:3001' },
      webServer: { command: 'npm run start:admin', url: 'http://localhost:3001' },
    },
  ],
});
```

```bash
npx playwright test --project=shop   # the admin server never starts
```

A project's servers start before its first test and stop when the run ends. A top-level `webServer` still works, and starts for every run.
