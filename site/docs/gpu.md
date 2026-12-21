---
title: GPU rendering
description: Tests of pages with WebGL, big canvases or heavy filters can use your graphics card instead of your CPU.
---

```facts
Option: `gpu`
Default: `'auto'` on Linux with a GPU and outside CI, otherwise `'off'`
Browsers: headless Chromium on Linux
Environment: `FLASHWRIGHT_GPU` overrides the default
```

Headless Chromium draws everything on the CPU. That's fine for most pages, but a 3D chart or a map keeps a whole core busy, and your tests wait for it.

With `'auto'`, Flashwright notices which test files spend at least a second and half a CPU core on drawing, and runs those with the GPU next time. Other files stay on the CPU, and so do files that take screenshots, because a GPU can draw slightly different pixels.

To use it for everything, or for one project:

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  projects: [
    { name: 'app' },
    { name: 'dashboards', testMatch: /charts/, use: { gpu: 'on' } },
  ],
});
```

A dashboard with a WebGL chart behind blurred cards ran 3.1 times faster with one worker and 6.8 times faster with four. An ordinary page gains nothing, and each GPU browser needs 50 to 200 ms more to show its first page, so `'auto'` is usually what you want.

`gpu: 'off'` turns it off. You need a graphics driver that Chromium can use through Vulkan. Where there is none, the option does nothing.
