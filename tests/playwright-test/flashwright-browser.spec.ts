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
 * Flashwright: headless tests that name no browser run in Flashwright Browser, and in Chromium where
 * that one can't do what they ask for (see playwright-core's flashwrightBrowser.ts).
 */

import fs from 'fs';
import path from 'path';

import { flashwrightBrowser, registry } from '../../packages/playwright-core/lib/coreBundle';
import { test, expect } from './playwright-test-fixtures';

const isUsed = () => {
  const setting = process.env.FLASHWRIGHT_BROWSER;
  delete process.env.FLASHWRIGHT_BROWSER;
  const status = flashwrightBrowser.flashwrightBrowserStatus();
  if (setting !== undefined) {
    process.env.FLASHWRIGHT_BROWSER = setting;
  }
  return status === 'used';
};
test.skip(!isUsed(), 'Flashwright Browser is not installed or has no build for this machine');

const env = { FLASHWRIGHT_BROWSER: undefined };
const chromiumVersion = registry.registry.findExecutable('chromium-headless-shell')!.browserVersion;

/** Each test logs its title and the browser it ran in. */
const helper = `
  import { test as base, expect } from '@playwright/test';
  export const test = base.extend({
    log: [async ({ browser }, use, testInfo) => {
      await use();
      console.log('%% ' + testInfo.title + ': ' + (browser.version() === '${chromiumVersion}' ? 'chromium' : 'flashwright'));
    }, { auto: true }],
  });
  export { expect };
`;

test('should run headless tests in Flashwright Browser unless they need Chromium', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'helper.ts': helper,
      'default.spec.ts': `
        import { test, expect } from './helper';
        test('default', async ({ page }) => {
          await page.setContent('<button onclick="this.textContent = 1 + 1">Add</button>');
          await page.getByRole('button').click();
          await expect(page.getByRole('button')).toHaveText('2');
        });
      `,
      'known-arg.spec.ts': `
        import { test } from './helper';
        test.use({ launchOptions: { args: ['--lang=nb-NO'] } });
        test('known argument', async ({ page }) => {});
      `,
      'other-arg.spec.ts': `
        import { test } from './helper';
        test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream'] } });
        test('other argument', async ({ page }) => {});
      `,
      'channel.spec.ts': `
        import { test } from './helper';
        test.use({ channel: 'chromium-headless-shell' });
        test('channel', async ({ page }) => {});
      `,
    },
    {},
    env
  );
  expect(result.exitCode).toBe(0);
  expect(result.outputLines.sort()).toEqual(['channel: chromium', 'default: flashwright', 'known argument: flashwright', 'other argument: chromium']);
});

test('should run every test in Chromium with FLASHWRIGHT_BROWSER=chromium', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'helper.ts': helper,
      'a.spec.ts': `
        import { test } from './helper';
        test('default', async ({ page }) => {});
      `,
    },
    {},
    { FLASHWRIGHT_BROWSER: 'chromium' }
  );
  expect(result.exitCode).toBe(0);
  expect(result.outputLines).toEqual(['default: chromium']);
});

test('should compare screenshots in Chromium', async ({ runInlineTest }) => {
  const files = {
    'helper.ts': helper,
    'menu.ts': `
      import { expect } from './helper';
      export const checkMenu = page => expect(page).toHaveScreenshot('menu.png');
    `,
    'direct.spec.ts': `
      import { test, expect } from './helper';
      test('direct', async ({ page }) => {
        await page.setContent('<h1>Direct</h1>');
        await expect(page).toHaveScreenshot('direct.png');
      });
    `,
    'imported.spec.ts': `
      import { test } from './helper';
      import { checkMenu } from './menu';
      test('imported', async ({ page }) => {
        await page.setContent('<h1>Menu</h1>');
        await checkMenu(page);
      });
    `,
    'none.spec.ts': `
      import { test } from './helper';
      test('none', async ({ page }) => {});
    `,
  };
  const update = await runInlineTest(files, { 'update-snapshots': true, 'workers': 1 }, env);
  expect(update.exitCode).toBe(0);
  expect(update.outputLines.sort()).toEqual(['direct: chromium', 'imported: chromium', 'none: flashwright']);
  const compare = await runInlineTest(files, { workers: 1 }, { FLASHWRIGHT_BROWSER: 'chromium' });
  expect(compare.exitCode).toBe(0);
  expect(compare.passed).toBe(3);
});

test('should not write a baseline from the browser the test did not ask for', async ({ runInlineTest }) => {
  const files = (use: string) => ({
    'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      ${use}
      test('hidden', async ({ page }) => {
        await expect(page)['toHave' + 'Screenshot']('page.png');
      });
    `,
  });
  const result = await runInlineTest(files(''), { 'update-snapshots': true }, env);
  expect(result.exitCode).toBe(1);
  expect(result.output).toContain('ran in Flashwright Browser, which draws some pixels differently');
  const chosen = await runInlineTest(files(`test.use({ channel: 'flashwright-browser' });`), { 'update-snapshots': true }, env);
  expect(chosen.exitCode).toBe(0);
});

test('should run in Chromium and say so once when Flashwright Browser is not installed', async ({ runInlineTest }, testInfo) => {
  const browsers = testInfo.outputPath('browsers');
  fs.mkdirSync(browsers);
  for (const name of ['chromium-headless-shell', 'ffmpeg']) {
    const { directory } = registry.registry.findExecutable(name)!;
    fs.symlinkSync(directory!, path.join(browsers, path.basename(directory!)), 'junction');
  }
  const file = `
    import { test } from './helper';
    test('default', async ({ page }) => {});
  `;
  const files = { 'helper.ts': helper, 'a.spec.ts': file, 'b.spec.ts': file };
  const result = await runInlineTest(files, { workers: 2 }, { ...env, PLAYWRIGHT_BROWSERS_PATH: browsers });
  expect(result.exitCode).toBe(0);
  expect(result.outputLines).toEqual(['default: chromium', 'default: chromium']);
  expect(result.output.split('Flashwright Browser is not installed').length).toBe(2);

  const silent = await runInlineTest(files, { workers: 2 }, { FLASHWRIGHT_BROWSER: 'chromium', PLAYWRIGHT_BROWSERS_PATH: browsers });
  expect(silent.exitCode).toBe(0);
  expect(silent.output).not.toContain('Flashwright Browser');
});

test('should install Flashwright Browser with Chromium', async ({ startCLICommand }) => {
  const install = async (args: string[], setting?: string) => {
    const child = await startCLICommand({}, 'install', ['--dry-run', ...args], {}, { FLASHWRIGHT_BROWSER: setting });
    expect((await child.exited).exitCode).toBe(0);
    return child.output;
  };
  expect(await install(['chromium'])).toContain('flashwright-browser');
  expect(await install([])).toContain('flashwright-browser');
  expect(await install(['chromium', '--no-shell'])).not.toContain('flashwright-browser');
  expect(await install(['firefox'])).not.toContain('flashwright-browser');
  expect(await install(['chromium'], 'chromium')).not.toContain('flashwright-browser');
  expect(await install([], 'chromium')).not.toContain('flashwright-browser');
});
