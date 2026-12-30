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
 * Flashwright: skips the tests that Flashwright Browser is known to fail, listed in
 * flashwrightBrowserFailures.txt as "<file> › <title>", so that a new failure stands out.
 * PWTEST_KNOWN_FAILURES=run runs them too, to see which ones pass by now.
 */

import fs from 'fs';
import path from 'path';

import type { Reporter } from '@playwright/test/reporter';

class FlashwrightBrowserReporter implements Reporter {
  async preprocess({ suite, testRun }: Parameters<NonNullable<Reporter['preprocess']>>[0]) {
    if (process.env.PWTEST_KNOWN_FAILURES === 'run') {
      return;
    }
    const list = await fs.promises.readFile(path.join(__dirname, 'flashwrightBrowserFailures.txt'), 'utf8');
    const failures = new Set(list.split('\n').filter(line => line && !line.startsWith('#')));
    for (const test of suite.allTests()) {
      const [, , file, ...titles] = test.titlePath();
      if (failures.has([file.replaceAll('\\', '/'), ...titles].join(' › '))) {
        testRun.fixme(test, 'known to fail in Flashwright Browser');
      }
    }
  }

  printsToStdio() {
    return false;
  }
}

export default FlashwrightBrowserReporter;
