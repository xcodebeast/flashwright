/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import fs from 'fs';
import { pipeline } from 'stream/promises';
import * as yazl from 'yazl';
import { expect, playwrightTest } from '../config/browserTest';
import { traceViewerFixtures } from '../config/traceViewerFixtures';
import type { TraceViewerFixtures } from '../config/traceViewerFixtures';

const test = playwrightTest.extend<TraceViewerFixtures>(traceViewerFixtures);

test('switching traces releases the video and its thumbnails', async ({ showTraceViewer, asset }, testInfo) => {
  const movie = asset('movie.webm');
  const movieSize = fs.statSync(movie).size;
  const videoTrace = testInfo.outputPath('video.zip');
  const plainTrace = testInfo.outputPath('plain.zip');
  for (const file of [videoTrace, plainTrace]) {
    const zip = new yazl.ZipFile();
    const events: object[] = [
      {
        version: 10,
        type: 'context-options',
        origin: 'library',
        browserName: 'chromium',
        platform: 'linux',
        wallTime: Date.now(),
        monotonicTime: 1,
        options: {},
        title: file === videoTrace ? 'Video' : 'Plain',
      },
      { type: 'before', callId: 'call@1', startTime: 1, class: 'BrowserContext', method: 'newPage', params: {} },
      { type: 'after', callId: 'call@1', endTime: 5000 },
    ];
    if (file === videoTrace) {
      zip.addFile(movie, 'movie.webm');
      events.push({ type: 'video', pageId: 'page@1', file: 'movie.webm', width: 320, height: 240, timestamp: 1 });
    }
    zip.addBuffer(Buffer.from(events.map(event => JSON.stringify(event)).join('\n') + '\n'), 'trace.trace');
    zip.end();
    await pipeline(zip.outputStream, fs.createWriteStream(file));
  }

  const viewer = await showTraceViewer(undefined, { stdin: true });
  const { page } = viewer;
  await expect(page).toHaveTitle('Playwright Trace Viewer');
  await page.evaluate(movieSize => {
    const live = new Set<string>();
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob instanceof Blob && (blob.size === movieSize || blob.type === 'image/jpeg')) {
        live.add(url);
      }
      return url;
    };
    URL.revokeObjectURL = url => {
      live.delete(url);
      revoke(url);
    };
    (window as any).liveVideoURLs = live;
  }, movieSize);

  const liveCount = () => page.evaluate(() => (window as any).liveVideoURLs.size as number);
  for (let i = 0; i < 2; ++i) {
    viewer.process.write(videoTrace);
    /** At least one thumbnail must have been encoded before switching away. */
    await expect.poll(liveCount).toBeGreaterThan(1);
    viewer.process.write(plainTrace);
    await expect(page.locator('.workbench-loader-header .title')).toHaveText('Plain');
    await expect.poll(liveCount).toBe(0);
  }
});
