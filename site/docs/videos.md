---
title: Narrated videos
description: Turn a test run into a video with a voice, captions, a moving cursor and a camera that follows the action.
---

<figure><video controls playsinline preload="metadata" src="/media/narrated-video.mp4"></video><figcaption>A test recorded with <code>--video</code>. Turn the sound on.</figcaption></figure>

```bash
npx playwright test --video
```

You need `ffmpeg`. The video is in `test-results/video.mp4`, with a chapter for each test, and every test also gets its own clip. Without any changes to your tests, the captions come from what they click, type and check.

## Tell the story yourself

Use the `narrate` fixture to say what's going on:

```ts title="tests/schedule.spec.ts"
import { test, expect } from '@playwright/test';

test('keeps the schedule after a reload', async ({ page, narrate }) => {
  await page.goto('/schedule');
  await narrate('Choose the timezone and save the schedule.');
  await page.getByLabel('Timezone').fill('Europe/Oslo');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.reload();
  await expect(page.getByLabel('Timezone')).toHaveValue('Europe/Oslo');
  await narrate('The timezone stays selected after a reload.');
});
```

In a normal run, `narrate` does nothing, so you can leave it in.

## Video or demo?

| | `--video` | `--demo` |
| --- | --- | --- |
| For | your team | everyone else |
| Shows | test titles, a caption for each step, errors, and how many passed | the page and what `narrate` says |
| Failed tests | included, with their error | left out |

<figure><video controls playsinline preload="metadata" src="/media/narrated-demo.mp4"></video><figcaption>The same test with <code>--demo</code>.</figcaption></figure>

## Choose a voice

By default you hear your system's voice: `say` on macOS, the speech engine on Windows, or `espeak-ng` on Linux. There's a much more natural one that's free and runs on your machine:

```bash
npx playwright install-voice   # downloads Kokoro, about 500 MB
```

After that, every video uses it. If there's no voice at all, you get captions only.

## Settings

```ts title="playwright.config.ts"
import { defineConfig } from '@playwright/test';

export default defineConfig({
  narratedVideo: {
    mode: 'on',          // 'off' by default, 'on' like --video, 'demo' like --demo
    zoom: false,         // keep the whole page in view
    captions: true,      // text under the page
    voice: 'system',     // or 'auto' (default), 'kokoro', false, or your own function
    voiceName: 'Daniel', // which of your system's voices to use
  },
});
```

For a single run, use `--no-video-zoom`, `--no-video-captions` or `--no-video-voice`.

## Good to know

- **Use test data you're happy to share.** The captions show what your tests type, and that includes passwords.
- The timing in the video isn't your app's. Steps are held while the voice speaks, so it says nothing about speed.
- Recording makes a test wait briefly after each action, so that the browser has painted the result. Your normal runs aren't affected.
