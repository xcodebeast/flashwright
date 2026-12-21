---
title: Watch mode
description: Save a file, and the tests it affects run right away in your terminal.
---

```bash
npx playwright test --watch
```

When you save a test file, its tests run. When you save a helper or page object, the test files that import it run. Results appear about a quarter of a second after you save, for a test that opens a page.

It works together with the usual filters, so you can watch only what you're working on:

```bash
npx playwright test checkout --project=chromium --watch
```

While it's waiting, press `h` to see all keys. You can run everything, run only the failures, repeat the last run, show the browser, or change the project, file or title filter without leaving the terminal.

For a graphical view with traces of each step, Playwright's `--ui` is still there.
