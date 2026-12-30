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
 * Flashwright: headless launches that name no browser build run Flashwright Browser
 * (https://github.com/xcodebeast/flashwright-browser) where there is a build for the machine.
 * Launches that ask for something it doesn't have keep running Chromium's headless shell, and
 * FLASHWRIGHT_BROWSER=chromium keeps every launch there.
 */

import fs from 'fs';

import { canAccessFile } from '@utils/fileUtils';
import { debugMode } from '@utils/debug';
import { registry } from '../registry';

import type * as types from '../types';

export const kFlashwrightBrowser = 'flashwright-browser';

/** Arguments it implements, or that change nothing in it. It ignores others silently, so those launch Chromium. */
const supportedArgs = new Set([
  '--window-size',
  '--user-agent',
  '--lang',
  '--proxy-server',
  '--proxy-bypass-list',
  '--ignore-certificate-errors',
  '--disable-frame-rate-limit',
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
]);

let machineSupported: boolean | undefined;

/**
 * The Linux builds need AVX2 on x64 and the dot-product instructions of Armv8.2 on arm64. Time zones
 * come from the system, and a minimal container image may not have them.
 */
function isMachineSupported(): boolean {
  if (machineSupported === undefined) {
    machineSupported = fs.existsSync('/usr/share/zoneinfo/Etc/UTC');
    if (machineSupported && process.platform === 'linux') {
      try {
        const flags = /^(?:flags|Features)\s*:(.*)$/m.exec(fs.readFileSync('/proc/cpuinfo', 'utf8'))?.[1].split(' ') ?? [];
        machineSupported = flags.includes(process.arch === 'arm64' ? 'asimddp' : 'avx2');
      } catch {
        machineSupported = false;
      }
    }
  }
  return machineSupported;
}

/** Whether the launch, as the user wrote it, leaves the choice of the headless browser to Flashwright. */
function isDefaultLaunch(options: types.LaunchOptions): boolean {
  return (
    options.headless !== false &&
    debugMode() !== 'inspector' &&
    !options.channel &&
    !options.executablePath &&
    !options.chromiumSandbox &&
    !options.gpu &&
    !options.ignoreAllDefaultArgs &&
    !options.ignoreDefaultArgs?.length &&
    !(options.args ?? []).some(arg => !supportedArgs.has(arg.split('=')[0]))
  );
}

/**
 * Whether default launches on this machine run Flashwright Browser: 'missing' when they would,
 * but it isn't installed and Chromium's headless shell is.
 */
export function flashwrightBrowserStatus(): 'used' | 'missing' | 'off' {
  if (process.env.FLASHWRIGHT_BROWSER === 'chromium' || process.env.SELENIUM_REMOTE_URL) {
    return 'off';
  }
  const executable = registry.findExecutable(kFlashwrightBrowser);
  const file = executable?.executablePath();
  if (!file || executable!.installType === 'none' || !isMachineSupported()) {
    return 'off';
  }
  if (canAccessFile(file)) {
    return 'used';
  }
  /** An image or a cache made for Chromium keeps working. Without either, the launch says what to install. */
  const shell = registry.findExecutable('chromium-headless-shell')?.executablePath();
  return shell && canAccessFile(shell) ? 'missing' : 'used';
}

/** Whether this launch runs Chromium only because Flashwright Browser isn't installed. */
export function lacksFlashwrightBrowser(options: types.LaunchOptions): boolean {
  return isDefaultLaunch(options) && flashwrightBrowserStatus() === 'missing';
}

export function withFlashwrightBrowser<T extends types.LaunchOptions>(options: T): T {
  if (!isDefaultLaunch(options) || (options as any).__testHookSeleniumRemoteURL || flashwrightBrowserStatus() !== 'used') {
    return options;
  }
  return { ...options, channel: kFlashwrightBrowser };
}
