---
title: Doctor
description: One command that checks if your project is ready to run tests, and says what to do if it is not.
---

```bash
npx playwright doctor
```

```txt
Flashwright doctor

  ✓ Node.js v26.14.0
  ✓ Flashwright 1.64.1
  ✓ Config: playwright.config.ts, 1 project
  ✓ Project: 3 test files
  ✓ Chrome Headless Shell 159.0.8154.6 (used by (unnamed))
  · Video: ffmpeg at /usr/bin/ffmpeg
  · Video voice: Kokoro
  · Warm session: on

  No problems found.
```

It looks for the things that usually go wrong on a new machine:

- a Node.js version that's too old
- two copies of Playwright installed next to each other
- a config that doesn't load, or a project that finds no tests
- a browser that isn't installed, or system libraries it's missing
- no display for tests that show a browser window

It never changes anything. If it finds a problem that would stop a run, it exits with code 1, so you can use it as the first step of a CI job. For scripts, `--json` prints the same checks as JSON:

```bash
npx playwright doctor --json
```
