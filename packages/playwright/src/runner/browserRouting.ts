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

/**
 * Flashwright: headless tests run in Flashwright Browser unless the project names a browser (see
 * playwright-core's flashwrightBrowser.ts). It draws pages almost like Chromium, but a comparison
 * with a screenshot fails for a single pixel. So files that compare screenshots run in workers of
 * their own, in Chromium's headless shell, and the baselines people have keep matching. So do files
 * that set reuseHttpCache: each tab of Flashwright Browser has an HTTP cache of its own.
 */

import fs from 'fs';

import { cc } from '../common';

import type { FullProjectInternal } from '../common/config';
import type * as test from '../common/test';

export const kChromiumHashSuffix = '-chromium';
const filesForChromium = new Map<string, boolean>();

export function isChromiumWorkerHash(workerHash: string) {
  return workerHash.endsWith(kChromiumHashSuffix);
}

function fileNeedsChromium(file: string): boolean {
  let result = filesForChromium.get(file);
  if (result === undefined) {
    try {
      const source = fs.readFileSync(file, 'utf8');
      result =
        source.includes('toHaveScreenshot') ||
        source.includes('reuseHttpCache') ||
        (source.includes('toMatchSnapshot') && /screenshot\s*\(|\.png\b/.test(source));
    } catch {
      result = false;
    }
    filesForChromium.set(file, result);
  }
  return result;
}

function choosesBrowser(use: any) {
  return (
    (use.browserName ?? use.defaultBrowserType ?? 'chromium') !== 'chromium' ||
    !!use.connectOptions ||
    !!use.channel ||
    !!use.launchOptions?.channel ||
    !!use.launchOptions?.executablePath ||
    (use.headless ?? use.launchOptions?.headless) === false
  );
}

export function runsFlashwrightBrowser(project: FullProjectInternal) {
  /** Machines without a build for them, where splitting files between workers would only cost time. */
  const unavailable = process.platform === 'win32' || (process.platform === 'darwin' && process.arch !== 'arm64');
  return !unavailable && process.env.FLASHWRIGHT_BROWSER !== 'chromium' && !choosesBrowser(project.project.use);
}

let warned = false;

/** After an upgrade, or in an image made for Playwright, only Chromium may be installed. Workers notice it at launch. */
export function warnAboutMissingFlashwrightBrowser() {
  if (warned) {
    return;
  }
  warned = true;
  // eslint-disable-next-line no-restricted-properties
  process.stderr.write(
    'Flashwright Browser is not installed, so headless tests run in Chromium. Install it with: npx playwright install flashwright-browser\n' +
      'To keep Chromium and hide this message, set FLASHWRIGHT_BROWSER=chromium.\n'
  );
}

/** Called before the project's tests are grouped, like routeTestsToGpuWorkers. */
export function routeTestsToChromium(project: FullProjectInternal, projectSuite: test.Suite) {
  filesForChromium.clear();
  if (!runsFlashwrightBrowser(project)) {
    return;
  }
  const testFiles = new Map<string, boolean>();
  for (const test of projectSuite.allTests()) {
    const file = test._requireFile;
    if (!testFiles.has(file)) {
      /** Page objects and helpers that the file imports may compare or set options for it. */
      testFiles.set(file, !!project.project.use.reuseHttpCache || [file, ...cc.dependenciesForTestFile(file)].some(fileNeedsChromium));
    }
    if (testFiles.get(file) && !isChromiumWorkerHash(test._workerHash)) {
      test._workerHash += kChromiumHashSuffix;
    }
  }
}
