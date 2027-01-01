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
import path from 'path';

import { getActionGroup, renderParamsForCall, renderSubtitleForCall, renderTitleForCall, truncateParam } from '@isomorphic/protocolFormatter';
import { escapeHTML } from '@isomorphic/stringUtils';
import { jsonStringifyForceASCII } from '@utils/ascii';
import { createGuid } from '@utils/crypto';
import { debugMode } from '@utils/debug';
import { debugLogger } from '@utils/debugLogger';
import { defaultGpuMode } from '@utils/gpu';
import { currentZone } from '@utils/zones';
import { buildErrorContext } from './errorContext';
import { config, discouragedCalls, nearMisses, testType } from './common';
import * as globals from './globals';
import { createCustomMessageHandler, runDaemonForContext } from './mcp/test/browserBackend';
import { handBrowsersToSession, rememberRecycledContext, reportLaunch, returnSpeculativeBrowser, takeSpeculativeBrowser } from './speculativeBrowser';
import { didFinishTest, noteScreenshotComparison, settleGpuBeforeTest, stopTrackingGpuUsage, trackGpuUsage } from './gpuUsage';
import { canPreloadPages, preloadNextPage, recordFirstNavigation } from './preloadHistory';
import { NarratedVideoRecorder } from './narratedVideoRecorder';
import { CoverageImpactRecorder } from './coverageImpactRecorder';

import type {
  Fixtures,
  PlaywrightTestArgs,
  PlaywrightTestOptions,
  PlaywrightWorkerArgs,
  PlaywrightWorkerOptions,
  ScreenshotMode,
  TestInfo,
  TestType,
  VideoMode,
} from '../types/test';
import type { TestInfoImpl, TestStepInternal } from './worker/testInfo';
import type { ClientInstrumentationListener } from '../../playwright-core/src/client/clientInstrumentation';
import type { Playwright as PlaywrightImpl } from '../../playwright-core/src/client/playwright';
import type { Browser as BrowserImpl } from '../../playwright-core/src/client/browser';
import type { BrowserContext as BrowserContextImpl } from '../../playwright-core/src/client/browserContext';
import type {
  APIRequestContext as APIRequestContextImpl,
  NewContextOptions as APIRequestContextOptions,
} from '../../playwright-core/src/client/fetch';
import type { ChannelOwner } from '../../playwright-core/src/client/channelOwner';
import type { Page as PageImpl } from '../../playwright-core/src/client/page';
import type { BrowserContext, BrowserContextOptions, LaunchOptions, Page, Tracing } from 'playwright-core';

export { expect } from './matchers/expect';
export const _baseTest: TestType<{}, {}> = testType.rootTestType.test;

if ((process as any)['__pw_initiator__']) {
  const originalStackTraceLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 200;
  try {
    throw new Error('Requiring @playwright/test second time, \nFirst:\n' + (process as any)['__pw_initiator__'] + '\n\nSecond: ');
  } finally {
    Error.stackTraceLimit = originalStackTraceLimit;
  }
} else {
  (process as any)['__pw_initiator__'] = new Error().stack;
}

type TestFixtures = PlaywrightTestArgs &
  PlaywrightTestOptions & {
    _combinedContextOptions: BrowserContextOptions;
    _setupContextOptions: void;
    _setupArtifacts: void;
    _contextFactory: (options?: BrowserContextOptions) => Promise<{ context: BrowserContext; close: () => Promise<void> }>;
  };

type WorkerFixtures = PlaywrightWorkerArgs &
  PlaywrightWorkerOptions & {
    playwright: PlaywrightImpl;
    _browserOptions: LaunchOptions;
    _optionContextReuseMode: config.ContextReuseMode;
    _optionConnectOptions: PlaywrightWorkerOptions['connectOptions'];
    _reuseContext: boolean;
    _recycleContext: boolean;
    _reuseTab: boolean;
  };

/** Note: utility fixtures and _utilityTest are reused in electron package. Be mindful when changing them. */
type UtilityTestFixtures = Pick<TestFixtures, 'testIdAttribute' | 'request' | '_combinedContextOptions' | '_setupArtifacts'>;
type UtilityWorkerFixtures = Pick<WorkerFixtures, 'playwright' | 'screenshot' | 'trace'>;
const utilityFixtures: Fixtures<UtilityTestFixtures, UtilityWorkerFixtures> = {
  playwright: [
    async ({}, use) => {
      await use(require('playwright-core'));
    },
    { scope: 'worker', box: true },
  ],
  screenshot: ['off', { scope: 'worker', option: true, box: true }],
  trace: ['off', { scope: 'worker', option: true, box: true }],
  testIdAttribute: ['data-testid', { option: true, box: true }],
  _combinedContextOptions: [{}, { box: true }],
  _setupArtifacts: [
    async ({ playwright, screenshot, _combinedContextOptions }, use, testInfo) => {
      /**
       * This fixture has a separate zero-timeout slot to ensure that artifact collection
       * happens even after some fixtures or hooks time out.
       * Now that default test timeout is known, we can replace zero with an actual value.
       */
      testInfo.setTimeout(testInfo.project.timeout);

      const artifactsRecorder = new ArtifactsRecorder(playwright, tracing().artifactsDir(), screenshot);
      await artifactsRecorder.willStartTest(testInfo as TestInfoImpl);

      /** Flashwright: beforeAll and afterAll each set up this fixture again for the same test attempt. */
      let narratedVideo: NarratedVideoRecorder | undefined;
      if (testInfo.config.narratedVideo.mode !== 'off') {
        const info = testInfo as TestInfoImpl;
        info._narratedVideo ??= new NarratedVideoRecorder(info);
        narratedVideo = info._narratedVideo;
        for (const context of playwright._allContexts().filter(inCurrentLane)) {
          narratedVideo.didCreateBrowserContext(context);
        }
      }

      /** Flashwright: record V8 function coverage per passing test for --only-changed app-code selection. */
      let coverageImpactRecorder: CoverageImpactRecorder | undefined;
      if (testInfo.config.recordCoverage) {
        const info = testInfo as TestInfoImpl;
        info._coverageImpact ??= new CoverageImpactRecorder(info);
        coverageImpactRecorder = info._coverageImpact;
        for (const context of playwright._allContexts().filter(inCurrentLane)) {
          coverageImpactRecorder.didCreateBrowserContext(context);
        }
      }

      const tracingGroupSteps: TestStepInternal[] = [];
      const pausedContexts = new Set<BrowserContextImpl>();
      const csiListener: ClientInstrumentationListener = {
        onApiCallBegin: (data, channel) => {
          const testInfo = globals.currentTestInfo();
          if (!testInfo) {
            return;
          }
          if (channel.type === 'Tracing' && channel.method === 'tracingGroupEnd') {
            /** The "tracing.group" step ends together with the "tracing.groupEnd" call. */
            data.userData = (error?: Error) => tracingGroupSteps.pop()?.complete({ error });
            return;
          }
          /**
           * Flashwright: with gpu: 'auto', files that take screenshots stay on the CPU, where their
           * pixels match the baselines: toHaveScreenshot, toMatchSnapshot on a screenshot, or a
           * visual testing service.
           */
          if ((channel.type === 'Page' && channel.method === 'expectScreenshot') || data.apiName.endsWith('.screenshot')) {
            noteScreenshotComparison();
          }
          /** Flashwright: fixed waits, network idle and ignored timeouts are listed after the run. */
          discouragedCalls.noteDiscouragedCall(testInfo.testId, data.apiName, data.title, data.frames, channel);
          const zone = currentZone().data<TestStepInternal>('stepZone');
          const isExpectCall =
            (channel.type === 'Frame' && channel.method === 'expect') || (channel.type === 'Page' && channel.method === 'expectScreenshot');
          const isMatcher = zone && zone.category === 'expect' && isExpectCall;
          nearMisses.apiCallStarted(data, isMatcher ? zone.title : undefined);
          if (isMatcher) {
            data.callId = zone.stepId;
            return;
          }

          /** In the general case, create a step for each api call, use it as a callId. */
          const params = renderParamsForCall({ type: channel.type, method: channel.method, params: channel.params });
          const step = testInfo._addStep(
            {
              stack: data.frames,
              category: 'pw:api',
              title: renderTitle(channel.type, channel.method, channel.params, data.title),
              subtitle: renderSubtitle(channel.type, channel.method, channel.params),
              params,
              group: getActionGroup({ type: channel.type, method: channel.method }),
            },
            tracingGroupSteps[tracingGroupSteps.length - 1]
          );
          data.callId = step.stepId;
          narratedVideo?.onApiCall(step, { type: channel.type, method: channel.method, params: channel.params });
          if (channel.type === 'Tracing' && channel.method === 'tracingGroup') {
            /** The step will end later, when the corresponding "tracing.groupEnd" call finishes. */
            tracingGroupSteps.push(step);
          } else {
            data.userData = (error?: Error) => step.complete({ error });
          }
        },
        onApiCallEnd: data => {
          const completeStep = data.userData as ((error?: Error) => void) | undefined;
          completeStep?.(data.error);
          const testInfo = globals.currentTestInfo();
          if (testInfo) {
            nearMisses.apiCallEnded(testInfo.testId, data);
          }
        },
        onWillPause: ({ keepTestTimeout }) => {
          if (!keepTestTimeout) {
            globals.currentTestInfo()?._setIgnoreTimeouts(true);
          }
        },
        runBeforeCreateBrowserContext: async (options: BrowserContextOptions) => {
          for (const [key, value] of Object.entries(_combinedContextOptions)) {
            if (!(key in options)) {
              options[key as keyof BrowserContextOptions] = value;
            }
          }
        },
        runBeforeCreateRequestContext: async (options: APIRequestContextOptions) => {
          for (const [key, value] of Object.entries(_combinedContextOptions)) {
            if (!(key in options)) {
              options[key as keyof APIRequestContextOptions] = value;
            }
          }
        },
        runAfterCreateBrowserContext: async (context: BrowserContextImpl) => {
          laneOfContext.set(context, globals.currentLane());
          context.debugger.on('pausedstatechanged', () => {
            const paused = !!context.debugger.pausedDetails();
            if (pausedContexts.has(context) && !paused) {
              pausedContexts.delete(context);
              (testInfo as TestInfoImpl)._setIgnoreTimeouts(false);
            } else if (!pausedContexts.has(context) && paused) {
              pausedContexts.add(context);
              (testInfo as TestInfoImpl)._setIgnoreTimeouts(true);
            }
          });

          await artifactsRecorder.didCreateBrowserContext(context);
          narratedVideo?.didCreateBrowserContext(context);
          coverageImpactRecorder?.didCreateBrowserContext(context);
          const currentTestInfo = globals.currentTestInfo() as TestInfoImpl | undefined;
          if (currentTestInfo) {
            attachConnectedHeaderIfNeeded(currentTestInfo, context.browser());
            currentTestInfo._onCustomMessageCallback = createCustomMessageHandler(currentTestInfo, context);
            await runDaemonForContext(currentTestInfo, context);
          }
        },
        runAfterCreateRequestContext: async (context: APIRequestContextImpl) => {
          laneOfContext.set(context, globals.currentLane());
          await artifactsRecorder.didCreateRequestContext(context);
        },
        runBeforeCloseBrowserContext: async (context: BrowserContextImpl) => {
          await coverageImpactRecorder?.willCloseBrowserContext(context);
          await narratedVideo?.willCloseBrowserContext(context);
          await artifactsRecorder.willCloseBrowserContext(context);
        },
        runBeforeCloseRequestContext: async (context: APIRequestContextImpl) => {
          await artifactsRecorder.willCloseRequestContext(context);
        },
      };

      const clientInstrumentation = playwright._instrumentation;
      /** Flashwright: other lanes of this worker process (see config.workersPerProcess) share playwright. */
      const laneListener = globals.bindToCurrentLane(csiListener);
      clientInstrumentation.addListener(laneListener);

      await use();

      clientInstrumentation.removeListener(laneListener);
      await artifactsRecorder.didFinishTest();
      if (coverageImpactRecorder && !(testInfo as TestInfoImpl)._currentHookType()) {
        const record = await coverageImpactRecorder.finish();
        if (record && process.connected) {
          process.send!({ method: '__flashwright_coverage_impact__', params: { testId: testInfo.testId, record } });
        }
      }
      didFinishTest(testInfo as TestInfoImpl);
      const calls = discouragedCalls.takeDiscouragedCalls(testInfo.testId);
      if (calls.length && process.connected) {
        process.send!({ method: '__flashwright_discouraged__', params: { testId: testInfo.testId, calls } });
      }
      const misses = (testInfo as TestInfoImpl)._takeNearMisses();
      if (misses.length && process.connected) {
        process.send!({ method: '__flashwright_near_misses__', params: { testId: testInfo.testId, misses } });
      }
    },
    { auto: 'all-hooks-included', title: 'trace recording', box: true, timeout: 0 } as any,
  ],

  request: async ({ playwright }, use) => {
    const request = await playwright.request.newContext();
    await use(request);
    const hook = (test.info() as TestInfoImpl)._currentHookType();
    if (hook === 'beforeAll') {
      await request.dispose({
        reason: [
          `Fixture { request } from beforeAll cannot be reused in a test.`,
          `  - Recommended fix: use a separate { request } in the test.`,
          `  - Alternatively, manually create APIRequestContext in beforeAll and dispose it in afterAll.`,
          `See https://playwright.dev/docs/api-testing#sending-api-requests-from-ui-tests for more details.`,
        ].join('\n'),
      });
    } else {
      await request.dispose();
    }
  },
};

export const _utilityTest: TestType<UtilityTestFixtures, UtilityWorkerFixtures> = _baseTest.extend<UtilityTestFixtures, UtilityWorkerFixtures>(
  utilityFixtures
);

const playwrightFixtures: Fixtures<TestFixtures, WorkerFixtures, UtilityTestFixtures, UtilityWorkerFixtures> = {
  defaultBrowserType: ['chromium', { scope: 'worker', option: true, box: true }],
  browserName: [({ defaultBrowserType }, use) => use(defaultBrowserType), { scope: 'worker', option: true, box: true }],
  headless: [({ launchOptions }, use) => use(launchOptions.headless ?? true), { scope: 'worker', option: true, box: true }],
  channel: [({ launchOptions }, use) => use(launchOptions.channel), { scope: 'worker', option: true, box: true }],
  launchOptions: [{}, { scope: 'worker', option: true, box: true }],
  webSecurity: [true, { scope: 'worker', option: true, box: true }],
  preloadPages: [false, { scope: 'worker', option: true, box: true }],
  /** Flashwright: FLASHWRIGHT_ISOLATION=strict still sets the default. */
  isolation: [process.env.FLASHWRIGHT_ISOLATION === 'strict' ? 'strict' : 'recycled', { scope: 'worker', option: true, box: true }],
  connectOptions: [
    async ({ _optionConnectOptions }, use) => {
      await use(connectOptionsFromEnv() || _optionConnectOptions);
    },
    { scope: 'worker', option: true, box: true },
  ],
  video: ['off', { scope: 'worker', option: true, box: true }],
  /** Flashwright: 'auto' outside CI on Linux with a GPU, unless FLASHWRIGHT_GPU says otherwise. */
  gpu: [defaultGpuMode(), { scope: 'worker', option: true, box: true }],

  _browserOptions: [
    async ({ playwright, browserName, headless, channel, launchOptions, webSecurity, gpu }, use) => {
      const options: LaunchOptions = {
        handleSIGINT: false,
        ...launchOptions,
        tracesDir: tracing().tracesDir(),
        artifactsDir: tracing().artifactsDir(),
      };
      if (headless !== undefined) {
        options.headless = headless;
      }
      if (channel !== undefined) {
        options.channel = channel;
      }
      /** Flashwright: tests that compare screenshots or record V8 coverage run in Chromium. */
      if (
        browserName === 'chromium' &&
        !options.channel &&
        !options.executablePath &&
        options.headless !== false &&
        (globals.currentTestInfo()?._isChromiumWorker() || globals.currentTestInfo()?.config.recordCoverage)
      ) {
        options.channel = 'chromium-headless-shell';
      }
      if (!webSecurity) {
        /** Firefox and WebKit have no switch for it: Firefox's content.cors.disable fails every cross-origin request. */
        if (browserName !== 'chromium') {
          throw new Error(`webSecurity: false is only supported in Chromium, not in ${browserName}`);
        }
        options.args = [...(options.args ?? []), '--disable-web-security', '--allow-running-insecure-content'];
      }
      /**
       * Flashwright: see the gpu option. Headless Chromium only; where the machine has no usable GPU,
       * the browser renders on the CPU as usual.
       */
      if (browserName === 'chromium' && (gpu === 'on' || (gpu === 'auto' && !!globals.currentTestInfo()?._isGpuWorker()))) {
        (options as LaunchOptions & { gpu?: boolean }).gpu = true;
      }

      setPlaywrightDefault(playwright, '_defaultLaunchOptions', options);
      await use(options);
      setPlaywrightDefault(playwright, '_defaultLaunchOptions', undefined);
      /** Flashwright: in a warm session, a browser started ahead of time that no test used goes back. */
      await returnSpeculativeBrowser();
    },
    { scope: 'worker', auto: true, box: true },
  ],

  browser: [
    async ({ playwright, browserName, _browserOptions, connectOptions, _recycleContext, _reuseContext, gpu }, use, workerInfo) => {
      if (!['chromium', 'firefox', 'webkit'].includes(browserName)) {
        throw new Error(`Unexpected browserName "${browserName}", must be one of "chromium", "firefox" or "webkit"`);
      }

      if (connectOptions) {
        const browser = await playwright[browserName].connect(connectOptions.wsEndpoint, {
          ...connectOptions,
          exposeNetwork: connectOptions.exposeNetwork,
          headers: {
            /** HTTP headers are ASCII only (not UTF-8). */
            'x-playwright-launch-options': jsonStringifyForceASCII(_browserOptions),
            ...connectOptions.headers,
          },
        });
        await use(browser);
        await browser.close({ reason: 'Test ended.' });
        return;
      }

      /**
       * Flashwright: only the browser whose contexts are recycled gets the switches that keep their
       * renderers warm; browsers that tests launch themselves keep Playwright's defaults.
       */
      const recycleOptions = (_recycleContext ? { recycleContexts: true } : {}) as LaunchOptions;
      const launch = async () => {
        const speculativeBrowser = await takeSpeculativeBrowser(browserName, { ..._browserOptions, ...recycleOptions });
        if (speculativeBrowser) {
          reportAdoptedLaunch(_browserOptions);
        }
        /** Flashwright: lanes of a worker process (see config.workersPerProcess) share playwright's default launch options. */
        const browser = speculativeBrowser ?? (await playwright[browserName].launch({ ..._browserOptions, ...recycleOptions }));
        reportLaunch(browserName, { ..._browserOptions, ...recycleOptions });
        if (process.env.PLAYWRIGHT_DASHBOARD) {
          await browser.bind(`worker-${workerInfo.parallelIndex}`);
        }
        return browser as BrowserImpl;
      };
      /**
       * Flashwright: the workers of a process (see config.workersPerProcess) share a browser launched
       * with the same options, unless they reuse contexts the way Playwright does, which keeps one
       * context per browser.
       */
      const lane = globals.currentLane();
      const shared =
        lane && !(_reuseContext && !_recycleContext)
          ? joinSharedBrowser(lane, browserName, { ..._browserOptions, ...recycleOptions }, launch)
          : undefined;
      const browser = shared ? await shared.browser : await launch();
      if (!shared) {
        laneOfContext.set(browser, lane);
      }
      /**
       * Flashwright: with gpu: 'auto', a browser that renders on the CPU measures what each test's
       * rendering took. A browser that workers share cannot tell their tests apart.
       */
      const measureGpu = gpu === 'auto' && browserName === 'chromium' && !(_browserOptions as { gpu?: boolean }).gpu && !lane;
      if (measureGpu) {
        trackGpuUsage(browser);
      }
      await use(browser);
      if (measureGpu) {
        await stopTrackingGpuUsage();
      }
      if (shared && !shared.leave()) {
        return;
      }
      (browser as BrowserImpl)._contextOwner = undefined;
      /** Flashwright: in a warm session, the next run's workers take the browser over (see session.ts). */
      if (await handBrowsersToSession(browser, true)) {
        return;
      }
      /**
       * Flashwright: a graceful shutdown would delay the worker's exit, which the next tests wait for
       * (a failed test's worker is replaced). Contexts that tests left open still close gracefully.
       */
      if (browser.contexts().length) {
        await browser.close({ reason: 'Test ended.' });
      } else {
        await (browser as BrowserImpl)._killForExit('Test ended.');
      }
    },
    { scope: 'worker', timeout: 0 },
  ],

  acceptDownloads: [({ contextOptions }, use) => use(contextOptions.acceptDownloads ?? true), { option: true, box: true }],
  bypassCSP: [({ contextOptions }, use) => use(contextOptions.bypassCSP ?? false), { option: true, box: true }],
  colorScheme: [
    ({ contextOptions }, use) => use(contextOptions.colorScheme === undefined ? 'light' : contextOptions.colorScheme),
    { option: true, box: true },
  ],
  contrast: [
    ({ contextOptions }, use) => use(contextOptions.contrast === undefined ? 'no-preference' : contextOptions.contrast),
    { option: true, box: true },
  ],
  deviceScaleFactor: [({ contextOptions }, use) => use(contextOptions.deviceScaleFactor), { option: true, box: true }],
  extraHTTPHeaders: [({ contextOptions }, use) => use(contextOptions.extraHTTPHeaders), { option: true, box: true }],
  forcedColors: [
    ({ contextOptions }, use) => use(contextOptions.forcedColors === undefined ? 'none' : contextOptions.forcedColors),
    { option: true, box: true },
  ],
  geolocation: [({ contextOptions }, use) => use(contextOptions.geolocation), { option: true, box: true }],
  hasTouch: [({ contextOptions }, use) => use(contextOptions.hasTouch ?? false), { option: true, box: true }],
  httpCredentials: [({ contextOptions }, use) => use(contextOptions.httpCredentials), { option: true, box: true }],
  ignoreHTTPSErrors: [({ contextOptions }, use) => use(contextOptions.ignoreHTTPSErrors ?? false), { option: true, box: true }],
  isMobile: [({ contextOptions }, use) => use(contextOptions.isMobile ?? false), { option: true, box: true }],
  javaScriptEnabled: [({ contextOptions }, use) => use(contextOptions.javaScriptEnabled ?? true), { option: true, box: true }],
  waitForAnimations: [({ contextOptions }, use) => use(contextOptions.waitForAnimations ?? false), { option: true, box: true }],
  /** Flashwright: only the runner's recycled Chromium context can retain its HTTP cache. */
  reuseHttpCache: [false, { option: true, box: true }],
  instantAnimations: [({ contextOptions }, use) => use(contextOptions.instantAnimations ?? false), { option: true, box: true }],
  failFastWhenIdle: [({ contextOptions }, use) => use(contextOptions.failFastWhenIdle ?? true), { option: true, box: true }],
  blockResources: [({ contextOptions }, use) => use(contextOptions.blockResources), { option: true, box: true }],
  locatorPolicy: [({ contextOptions }, use) => use(contextOptions.locatorPolicy ?? 'any'), { option: true, box: true }],
  locale: [({ contextOptions }, use) => use(contextOptions.locale ?? 'en-US'), { option: true, box: true }],
  offline: [({ contextOptions }, use) => use(contextOptions.offline ?? false), { option: true, box: true }],
  networkThrottling: [({ contextOptions }, use) => use(contextOptions.networkThrottling), { option: true, box: true }],
  permissions: [({ contextOptions }, use) => use(contextOptions.permissions), { option: true, box: true }],
  proxy: [({ contextOptions }, use) => use(contextOptions.proxy), { option: true, box: true }],
  reducedMotion: [
    ({ contextOptions }, use) => use(contextOptions.reducedMotion === undefined ? 'no-preference' : contextOptions.reducedMotion),
    { option: true, box: true },
  ],
  screen: [({ contextOptions }, use) => use(contextOptions.screen), { option: true, box: true }],
  storageState: [({ contextOptions }, use) => use(contextOptions.storageState), { option: true, box: true }],
  clientCertificates: [({ contextOptions }, use) => use(contextOptions.clientCertificates), { option: true, box: true }],
  timezoneId: [({ contextOptions }, use) => use(contextOptions.timezoneId), { option: true, box: true }],
  userAgent: [({ contextOptions }, use) => use(contextOptions.userAgent), { option: true, box: true }],
  viewport: [
    ({ contextOptions }, use) => use(contextOptions.viewport === undefined ? { width: 1280, height: 720 } : contextOptions.viewport),
    { option: true, box: true },
  ],
  actionTimeout: [0, { option: true, box: true }],
  navigationTimeout: [0, { option: true, box: true }],
  baseURL: [
    async ({}, use) => {
      await use(process.env.PLAYWRIGHT_TEST_BASE_URL);
    },
    { option: true, box: true },
  ],
  serviceWorkers: [({ contextOptions }, use) => use(contextOptions.serviceWorkers ?? 'allow'), { option: true, box: true }],
  contextOptions: [{}, { option: true, box: true }],
  _combinedContextOptions: [
    async (
      {
        acceptDownloads,
        bypassCSP,
        clientCertificates,
        colorScheme,
        contrast,
        deviceScaleFactor,
        extraHTTPHeaders,
        forcedColors,
        hasTouch,
        geolocation,
        httpCredentials,
        ignoreHTTPSErrors,
        isMobile,
        javaScriptEnabled,
        waitForAnimations,
        instantAnimations,
        failFastWhenIdle,
        blockResources,
        locatorPolicy,
        locale,
        offline,
        networkThrottling,
        permissions,
        proxy,
        reducedMotion,
        screen,
        storageState,
        viewport,
        timezoneId,
        userAgent,
        baseURL,
        contextOptions,
        serviceWorkers,
      },
      use,
      _testInfo
    ) => {
      const options: BrowserContextOptions = {};
      if (acceptDownloads !== undefined) {
        options.acceptDownloads = acceptDownloads;
      }
      if (bypassCSP !== undefined) {
        options.bypassCSP = bypassCSP;
      }
      if (colorScheme !== undefined) {
        options.colorScheme = colorScheme;
      }
      if (contrast !== undefined) {
        options.contrast = contrast;
      }
      if (deviceScaleFactor !== undefined) {
        options.deviceScaleFactor = deviceScaleFactor;
      }
      if (extraHTTPHeaders !== undefined) {
        options.extraHTTPHeaders = extraHTTPHeaders;
      }
      if (forcedColors !== undefined) {
        options.forcedColors = forcedColors;
      }
      if (geolocation !== undefined) {
        options.geolocation = geolocation;
      }
      if (hasTouch !== undefined) {
        options.hasTouch = hasTouch;
      }
      if (httpCredentials !== undefined) {
        options.httpCredentials = httpCredentials;
      }
      if (ignoreHTTPSErrors !== undefined) {
        options.ignoreHTTPSErrors = ignoreHTTPSErrors;
      }
      if (isMobile !== undefined) {
        options.isMobile = isMobile;
      }
      if (javaScriptEnabled !== undefined) {
        options.javaScriptEnabled = javaScriptEnabled;
      }
      if (waitForAnimations !== undefined) {
        options.waitForAnimations = waitForAnimations;
      }
      if (instantAnimations !== undefined) {
        options.instantAnimations = instantAnimations;
      }
      if (failFastWhenIdle !== undefined) {
        options.failFastWhenIdle = failFastWhenIdle;
      }
      if (blockResources !== undefined) {
        options.blockResources = blockResources;
      }
      if (locatorPolicy !== undefined) {
        options.locatorPolicy = locatorPolicy;
      }
      if (locale !== undefined) {
        options.locale = locale;
      }
      if (offline !== undefined) {
        options.offline = offline;
      }
      if (networkThrottling !== undefined) {
        options.networkThrottling = networkThrottling;
      }
      if (permissions !== undefined) {
        options.permissions = permissions;
      }
      if (proxy !== undefined) {
        options.proxy = proxy;
      }
      if (reducedMotion !== undefined) {
        options.reducedMotion = reducedMotion;
      }
      if (screen !== undefined) {
        options.screen = screen;
      }
      if (storageState !== undefined) {
        options.storageState = storageState;
      }
      if (clientCertificates?.length) {
        options.clientCertificates = resolveClientCerticates(clientCertificates);
      }
      if (timezoneId !== undefined) {
        options.timezoneId = timezoneId;
      }
      if (userAgent !== undefined) {
        options.userAgent = userAgent;
      }
      if (viewport !== undefined) {
        options.viewport = viewport;
      }
      if (baseURL !== undefined) {
        options.baseURL = baseURL;
      }
      if (serviceWorkers !== undefined) {
        options.serviceWorkers = serviceWorkers;
      }

      await use({
        ...contextOptions,
        ...options,
      });
    },
    { scope: 'test', box: true },
  ],

  _setupContextOptions: [
    async ({ playwright, actionTimeout, navigationTimeout, testIdAttribute }, use, _testInfo) => {
      const testInfo = _testInfo as TestInfoImpl;
      if (testIdAttribute) {
        (require('playwright-core') as typeof import('playwright-core')).selectors.setTestIdAttribute(testIdAttribute);
      }
      testInfo.snapshotSuffix = process.platform;
      testInfo._onCustomMessageCallback = () =>
        Promise.reject(new Error('Only tests that use default Playwright context or page fixture support test_debug'));
      if (debugMode() === 'inspector') {
        (testInfo as TestInfoImpl)._setIgnoreTimeouts(true);
      }

      setPlaywrightDefault(playwright, '_defaultContextTimeout', actionTimeout || 0);
      setPlaywrightDefault(playwright, '_defaultContextNavigationTimeout', navigationTimeout || 0);
      await use();
      setPlaywrightDefault(playwright, '_defaultContextTimeout', undefined);
      setPlaywrightDefault(playwright, '_defaultContextNavigationTimeout', undefined);
    },
    { auto: 'all-hooks-included', title: 'context configuration', box: true } as any,
  ],

  _contextFactory: [
    /** mitigate dep-via-auto lack of traceability */
    async ({ browser, video, _reuseContext, _combinedContextOptions }, use, testInfo) => {
      const testInfoImpl = testInfo as TestInfoImpl;
      const videoMode = normalizeVideoMode(video);
      /**
       * Flashwright: reused contexts never record video; recycled ones only for tests whose every
       * attempt records it (see `context` below).
       */
      const captureVideo = shouldCaptureVideo(videoMode, testInfo);
      const contexts = new Map<BrowserContext, { close: () => Promise<void>; pagesWithVideo: Page[] }>();

      await use(async options => {
        throwIfInAllHook(testInfoImpl);
        const videoOptions: BrowserContextOptions = captureVideo ? videoRecordingOptions(video) : {};
        const context = (await browser.newContext({ ...videoOptions, ...options })) as BrowserContextImpl;

        let closed = false;
        const close = async () => {
          if (closed) {
            return;
          }
          closed = true;
          const closeReason = testInfo.status === 'timedOut' ? 'Test timeout of ' + testInfo.timeout + 'ms exceeded.' : 'Test ended.';
          await context.close({ reason: closeReason });
          const preserveVideo = captureVideo && shouldPreserveVideo(videoMode, testInfo);
          if (preserveVideo) {
            await saveVideos(testInfo, contexts.get(context)!.pagesWithVideo);
          }
        };

        const contextData = { close, pagesWithVideo: [] as Page[] };
        if (captureVideo) {
          context.on('page', page => contextData.pagesWithVideo.push(page));
        }
        contexts.set(context, contextData);
        return { context, close };
      });

      await Promise.all([...contexts.values()].map(data => data.close()));
    },
    { scope: 'test', title: 'context', box: true },
  ],

  _optionContextReuseMode: ['none', { scope: 'worker', option: true, box: true }],
  _optionConnectOptions: [undefined, { scope: 'worker', option: true, box: true }],

  reuseContext: [false, { scope: 'worker', option: true, box: true }],

  _reuseContext: [
    async ({ video, _optionContextReuseMode, reuseContext, _recycleContext, browserName, connectOptions, isolation }, use, workerInfo) => {
      /** Flashwright: each test of a run that makes a video records its own pages from their start. */
      if (workerInfo.config.narratedVideo.mode !== 'off') {
        await use(false);
        return;
      }
      let mode = _optionContextReuseMode;
      if (process.env.PW_TEST_REUSE_CONTEXT || reuseContext) {
        mode = 'when-possible';
      }
      const reuse =
        (mode === 'when-possible' && normalizeVideoMode(video) === 'off') ||
        _recycleContext ||
        reusesTab({ video, browserName, connectOptions, isolation });
      await use(reuse);
    },
    { scope: 'worker', title: 'context', box: true },
  ],

  /** Flashwright: the context is reused only for the tab reuse above, not by request (VS Code, reuseContext). */
  _reuseTab: [
    async ({ video, _optionContextReuseMode, reuseContext, _reuseContext, _recycleContext, browserName, connectOptions, isolation }, use) => {
      const requested =
        (!!process.env.PW_TEST_REUSE_CONTEXT || reuseContext || _optionContextReuseMode === 'when-possible') && normalizeVideoMode(video) === 'off';
      await use(_reuseContext && !_recycleContext && !requested && reusesTab({ video, browserName, connectOptions, isolation }));
    },
    { scope: 'worker', box: true },
  ],

  /**
   * Flashwright recycles contexts by default (a new tab per test in a warm context); an explicit
   * reuse request (VS Code, UI mode, the reuseContext option) keeps Playwright's own reuse, debug
   * sessions and connected browsers get a fresh context per test, and isolation: 'strict' restores
   * that always.
   */
  _recycleContext: [
    async ({ video, _optionContextReuseMode, reuseContext, connectOptions, browserName, isolation }, use, workerInfo) => {
      if (isolation !== 'recycled' && isolation !== 'strict') {
        throw new Error(`isolation must be 'recycled' or 'strict', not ${JSON.stringify(isolation)}`);
      }
      if (workerInfo.config.narratedVideo.mode !== 'off') {
        await use(false);
        return;
      }
      const explicitReuse = !!process.env.PW_TEST_REUSE_CONTEXT || reuseContext || _optionContextReuseMode === 'when-possible';
      const debugging = isDebugging();
      /** Only Chromium can recycle contexts, and a connected browser may be served by stock Playwright. */
      await use(
        browserName === 'chromium' &&
          !explicitReuse &&
          !debugging &&
          !connectOptions &&
          isolation === 'recycled' &&
          kRecyclingVideoModes.has(normalizeVideoMode(video))
      );
    },
    { scope: 'worker', box: true },
  ],

  context: async (
    { browser, video, trace, preloadPages, reuseHttpCache, _reuseContext, _recycleContext, _reuseTab, _contextFactory },
    use,
    testInfoPublic
  ) => {
    const browserImpl = browser as BrowserImpl;
    const testInfo = testInfoPublic as TestInfoImpl;
    const show = typeof video === 'string' ? undefined : video.show;
    attachConnectedHeaderIfNeeded(testInfo, browserImpl);
    /**
     * Flashwright: with video on retries only, first attempts use the recycled context and the
     * attempts that record video get a new one. A recycled context records the video of tests whose
     * every attempt records one.
     */
    const videoMode = normalizeVideoMode(video);
    const captureVideo = shouldCaptureVideo(videoMode, testInfo);
    if (!_reuseContext || (captureVideo && (!_recycleContext || !kVideoModesRecordingEveryAttempt.has(videoMode)))) {
      const { context, close } = await _contextFactory();
      await settleGpuBeforeTest();
      await installScreencastTitleUpdater(testInfo, context, show?.test);
      await use(context);
      await close();
      return;
    }

    if (!_recycleContext) {
      const context = await browserImpl._wrapApiCall(() => browserImpl._newContextForReuse({}, _reuseTab), { internal: true });
      await settleGpuBeforeTest();
      await installScreencastTitleUpdater(testInfo, context, show?.test);
      await use(context);
      const closeReason = testInfo.status === 'timedOut' ? 'Test timeout of ' + testInfo.timeout + 'ms exceeded.' : 'Test ended.';
      await browserImpl._wrapApiCall(() => browserImpl._disconnectFromReusedContext(closeReason), { internal: true });
      return;
    }

    /**
     * Flashwright: a recycled context is created and closed through the public methods, so the
     * calls are logged, traced and reported like a fresh context.
     */
    throwIfInAllHook(testInfo);
    const slot = laneSlot();
    /** Flashwright: workerIndex changes when a worker is replaced, even if it keeps the same slot. */
    const context = (await browser.newContext({
      [kRecycleContext]: slot || true,
      httpCacheOwner: reuseHttpCache === true ? testInfo.workerIndex : undefined,
      ...(captureVideo ? videoRecordingOptions(video) : {}),
    } as BrowserContextOptions)) as BrowserContextImpl;
    rememberRecycledContext(browser);
    /** Flashwright: see gpu: 'auto'. */
    await settleGpuBeforeTest();
    const pagesWithVideo: Page[] = [];
    const onPage = (page: Page) => pagesWithVideo.push(page);
    if (captureVideo) {
      context.on('page', onPage);
    }
    /**
     * Flashwright: the next test's page loads while this one runs (see preloadHistory.ts). Tests
     * whose first run is traced start tracing before they navigate: they get no preload. Nor do
     * tests that record video, whose video starts with their page.
     */
    const traceMode = (typeof trace === 'string' ? trace : trace?.mode) ?? 'off';
    const preloading =
      preloadPages &&
      !captureVideo &&
      ['off', 'on-first-retry', 'on-all-retries', 'retry-with-trace'].includes(traceMode) &&
      canPreloadPages(testInfo);
    const takenAt = preloading ? preloadNextPage(browserImpl, testInfo, slot) : 0;
    await installScreencastTitleUpdater(testInfo, context, show?.test);
    await use(context);
    const closeReason = testInfo.status === 'timedOut' ? 'Test timeout of ' + testInfo.timeout + 'ms exceeded.' : 'Test ended.';
    await context.close({ reason: closeReason, [kRecycleContext]: true } as { reason: string });
    context.off('page', onPage);
    if (captureVideo && shouldPreserveVideo(videoMode, testInfo)) {
      await saveVideos(testInfo, pagesWithVideo);
    }
    if (preloading) {
      recordFirstNavigation(context, testInfo, takenAt);
    }
  },

  narrate: async ({}, use, testInfo) => {
    await use(async (text: string, page?: Page) => {
      if (typeof text !== 'string' || !text.trim()) {
        throw new Error('narrate() needs a sentence to say.');
      }
      const video = (testInfo as TestInfoImpl)._narratedVideo;
      await video?.narrate(text, page);
    });
  },

  page: async ({ context, _reuseContext, _recycleContext }, use) => {
    /** Flashwright: a recycled context hands out the tab it prepared for this test. */
    if (!_reuseContext || _recycleContext) {
      const page = await context.newPage();
      /** Flashwright: wait for V8 coverage to attach before the test navigates. */
      await (globals.currentTestInfo() as TestInfoImpl | undefined)?._coverageImpact?.waitForPage(context as BrowserContextImpl, page as PageImpl);
      await use(page);
      return;
    }

    /** First time we are reusing the context, we should create the page. */
    let [page] = context.pages();
    if (!page) {
      page = await context.newPage();
    }
    /** Flashwright: wait for V8 coverage to attach before the test navigates. */
    await (globals.currentTestInfo() as TestInfoImpl | undefined)?._coverageImpact?.waitForPage(context as BrowserContextImpl, page as PageImpl);
    await use(page);
  },

  mount: async ({ page, baseURL, locatorPolicy }, use) => {
    /**
     * exposeFunctions turns any callbacks in props into real, browser-callable
     * functions that dispatch back to the test.
     */
    const callMount = (params: { story: string; props?: Record<string, any> }) =>
      page.evaluate(
        async p => {
          const w = window as any;
          if (typeof w.mount !== 'function') {
            throw new Error('The gallery page does not define window.mount().');
          }
          await w.mount(p);
        },
        params,
        { exposeFunctions: true }
      );
    await use(async (storyId: string, props?: any) => {
      if (!baseURL) {
        throw new Error('mount() requires `baseURL` to point at the component gallery. Set it in your Playwright config.');
      }
      /** The gallery is a single page (served at baseURL) that exposes window.mount()/window.unmount(). */
      await page.goto(baseURL);
      await callMount({ story: storyId, props });
      /**
       * Points at the gallery root, scope the queries: component.getByRole(...).
       * Flashwright: locatorPolicy 'test-id' only allows the root as an internal locator.
       */
      return Object.assign(page.locator(locatorPolicy === 'test-id' ? 'internal:control=mount-root' : '#root'), {
        /**
         * update() re-renders the same story with new props without navigating; if the gallery
         * reuses its root/instance, the framework reconciles and component state is preserved.
         */
        update: (newProps?: any) => callMount({ story: storyId, props: newProps }),
        unmount: () =>
          page.evaluate(async () => {
            await (window as any).unmount?.();
          }),
      });
    });
  },
};

type ScreenshotOption = PlaywrightWorkerOptions['screenshot'] | undefined;

/**
 * Flashwright: video modes in which the first attempts record no video, so their tests can reuse a
 * context and its tab; and those in which tests can recycle contexts: every attempt records video,
 * in the tab that the recycled context opens for it, or first attempts record none.
 */
const kReusingVideoModes = new Set<VideoMode>(['off', 'on-first-retry', 'on-all-retries']);
const kVideoModesRecordingEveryAttempt = new Set<VideoMode>(['on', 'retain-on-failure', 'retain-on-failure-and-retries']);
const kRecyclingVideoModes = new Set<VideoMode>([...kReusingVideoModes, ...kVideoModesRecordingEveryAttempt]);

/**
 * Flashwright: Firefox and WebKit cannot recycle contexts, and opening a page there takes most of
 * a short test (about 90 ms in Firefox): unless isolation is 'strict', their tests reuse one
 * context and its tab, reset between tests the way Playwright's reuseContext does.
 */
function reusesTab(options: { video: PlaywrightWorkerOptions['video']; browserName: string; connectOptions: unknown; isolation: string }): boolean {
  return (
    options.browserName !== 'chromium' &&
    options.isolation === 'recycled' &&
    !isDebugging() &&
    !options.connectOptions &&
    kReusingVideoModes.has(normalizeVideoMode(options.video))
  );
}

function videoRecordingOptions(video: PlaywrightWorkerOptions['video']): BrowserContextOptions {
  const show = typeof video === 'string' ? undefined : video.show;
  return {
    recordVideo: {
      dir: tracing().artifactsDir(),
      size: typeof video === 'string' ? undefined : video.size,
      fps: typeof video === 'string' ? undefined : video.fps,
      showActions: show?.actions,
    },
  };
}

/** A test's videos are numbered across its contexts. */
const savedVideoCount = new WeakMap<TestInfo, number>();

async function saveVideos(testInfo: TestInfo, pages: Page[]) {
  const videos = pages.map(p => p.video()).filter(video => !!video);
  await Promise.all(
    videos.map(async v => {
      try {
        const counter = savedVideoCount.get(testInfo) ?? 0;
        savedVideoCount.set(testInfo, counter + 1);
        const savedPath = testInfo.outputPath(`video${counter ? '-' + counter : ''}.webm`);
        await v.saveAs(savedPath);
        testInfo.attachments.push({ name: 'video', path: savedPath, contentType: 'video/webm' });
      } catch {
        /** Silent catch empty videos. */
      }
    })
  );
}

function isDebugging() {
  return !!process.env.PWDEBUG || !!(globals.currentTestInfo() as TestInfoImpl | null)?._configInternal.configCLIOverrides.debug;
}

function normalizeVideoMode(video: VideoMode | 'retry-with-video' | { mode: VideoMode } | undefined): VideoMode {
  if (!video) {
    return 'off';
  }
  let videoMode = typeof video === 'string' ? video : video.mode;
  if (videoMode === 'retry-with-video') {
    videoMode = 'on-first-retry';
  }
  return videoMode;
}

function shouldCaptureVideo(videoMode: VideoMode, testInfo: TestInfo) {
  /** Flashwright: --video records the page itself (see narratedVideoRecorder.ts). */
  if (testInfo.config.narratedVideo.mode !== 'off') {
    return false;
  }
  return (
    videoMode === 'on' ||
    videoMode === 'retain-on-failure' ||
    videoMode === 'retain-on-failure-and-retries' ||
    (videoMode === 'on-first-retry' && testInfo.retry === 1) ||
    (videoMode === 'on-all-retries' && testInfo.retry > 0) ||
    (videoMode === 'retain-on-first-failure' && testInfo.retry === 0)
  );
}

function shouldPreserveVideo(videoMode: VideoMode, testInfo: TestInfo) {
  const testFailed = testInfo.status !== testInfo.expectedStatus;
  switch (videoMode) {
    case 'on':
    case 'on-first-retry':
    case 'on-all-retries':
      return true;
    case 'retain-on-failure':
    case 'retain-on-first-failure':
      return testFailed;
    case 'retain-on-failure-and-retries':
      return testFailed || testInfo.retry > 0;
    default:
      return false;
  }
}

function normalizeScreenshotMode(screenshot: ScreenshotOption): ScreenshotMode {
  if (!screenshot) {
    return 'off';
  }
  return typeof screenshot === 'string' ? screenshot : screenshot.mode;
}

function attachConnectedHeaderIfNeeded(testInfo: TestInfo, browser: BrowserImpl | null) {
  const connectHeaders: { name: string; value: string }[] | undefined = browser?._connection.headers;
  if (!connectHeaders) {
    return;
  }
  for (const header of connectHeaders) {
    if (header.name !== 'x-playwright-attachment') {
      continue;
    }
    const [name, value] = header.value.split('=');
    if (!name || !value) {
      continue;
    }
    if (testInfo.attachments.some(attachment => attachment.name === name)) {
      continue;
    }
    testInfo.attachments.push({ name, contentType: 'text/plain', body: Buffer.from(value) });
  }
}

function resolveFileToConfig(file: string | undefined) {
  const config = test.info().config.configFile;
  if (!config || !file) {
    return file;
  }
  if (path.isAbsolute(file)) {
    return file;
  }
  return path.resolve(path.dirname(config), file);
}

type ClientCertificates = NonNullable<PlaywrightTestOptions['clientCertificates']>;

function resolveClientCerticates(clientCertificates: ClientCertificates): ClientCertificates {
  for (const cert of clientCertificates) {
    cert.certPath = resolveFileToConfig(cert.certPath);
    cert.keyPath = resolveFileToConfig(cert.keyPath);
    cert.pfxPath = resolveFileToConfig(cert.pfxPath);
  }
  return clientCertificates;
}

const kTracingStarted = Symbol('kTracingStarted');

/** Flashwright: a browser launched ahead of time still shows up as the "Launch browser" step. */
function reportAdoptedLaunch(options: LaunchOptions) {
  const testInfo = globals.currentTestInfo();
  if (!testInfo) {
    return;
  }
  const channel = { type: 'BrowserType', method: 'launch', params: options as Record<string, any> };
  testInfo
    ._addStep({
      category: 'pw:api',
      title: renderTitle(channel.type, channel.method, channel.params, undefined),
      subtitle: renderSubtitle(channel.type, channel.method, channel.params),
      params: renderParamsForCall(channel),
      group: getActionGroup(channel),
    })
    .complete({});
}

function throwIfInAllHook(testInfo: TestInfoImpl) {
  const hook = testInfo._currentHookType();
  if (hook === 'beforeAll' || hook === 'afterAll') {
    throw new Error(
      [
        `"context" and "page" fixtures are not supported in "${hook}" since they are created on a per-test basis.`,
        `If you would like to reuse a single page between tests, create context manually with browser.newContext(). See https://aka.ms/playwright/reuse-page for details.`,
        `If you would like to configure your page before each test, do that in beforeEach hook instead.`,
      ].join('\n')
    );
  }
}

/** Flashwright: marks a newContext()/close() call made by the test runner for a recycled context. */
const kRecycleContext = Symbol.for('flashwright.recycleContext');

function connectOptionsFromEnv() {
  const wsEndpoint = process.env.PW_TEST_CONNECT_WS_ENDPOINT;
  if (!wsEndpoint) {
    return undefined;
  }
  const headers = process.env.PW_TEST_CONNECT_HEADERS ? JSON.parse(process.env.PW_TEST_CONNECT_HEADERS) : undefined;
  return {
    wsEndpoint,
    headers,
    exposeNetwork: process.env.PW_TEST_CONNECT_EXPOSE_NETWORK,
  };
}

type SnapshotRecorderMode = 'on' | 'off' | 'only-on-failure' | 'on-first-failure';

class SnapshotRecorder {
  private _ordinal = 0;
  private _temporary: string[] = [];
  /** Flashwright: recycled contexts whose pages wait for the test's outcome (see captureTemporary). */
  private _awaitingOutcome: { browser: BrowserImpl; slot: string | undefined }[] = [];

  constructor(
    private _artifactsRecorder: ArtifactsRecorder,
    private _mode: SnapshotRecorderMode,
    private _name: string,
    private _contentType: string,
    private _extension: string,
    private _doSnapshot: (page: PageImpl, path: string) => Promise<void>,
    private _failureScreenshotOptions?: { fullPage?: boolean; omitBackground?: boolean }
  ) {}

  fixOrdinal() {
    /**
     * Since beforeAll(s), test and afterAll(s) reuse the same TestInfo, make sure we do not
     * overwrite previous screenshots.
     */
    this._ordinal = this.testInfo.attachments.filter(a => a.name === this._name).length;
  }

  private shouldCaptureUponFinish() {
    return (
      this._mode === 'on' ||
      (this._mode === 'only-on-failure' && this.testInfo._isFailure()) ||
      (this._mode === 'on-first-failure' && this.testInfo._isFailure() && this.testInfo.retry === 0)
    );
  }

  async maybeCapture() {
    if (!this.shouldCaptureUponFinish()) {
      return;
    }

    await Promise.all(
      this._artifactsRecorder._playwright
        ._allPages()
        .filter(page => inCurrentLane(page.context()))
        .map(page => this._snapshotPage(page, false))
    );
  }

  async persistTemporary() {
    const capture = this.shouldCaptureUponFinish();
    await Promise.all(this._awaitingOutcome.splice(0).map(({ browser, slot }) => browser._settleRecycledScreenshots(slot, capture).catch(() => {})));
    if (capture) {
      await Promise.all(
        this._temporary.map(async file => {
          try {
            /** A page that could not be captured left no file. */
            if (!fs.existsSync(file)) {
              return;
            }
            const path = this._createAttachmentPath();
            await fs.promises.rename(file, path);
            this._attach(path);
          } catch {}
        })
      );
    }
  }

  async captureTemporary(context: BrowserContextImpl) {
    if (!(this._mode === 'on' || this._mode === 'only-on-failure' || (this._mode === 'on-first-failure' && this.testInfo.retry === 0))) {
      return;
    }
    /**
     * Flashwright: these screenshots are kept only when the test fails after its context closed.
     * The pages of a recycled context stop and wait for the test's outcome instead: they are
     * captured into the same files only if the test failed (see the server's prepareFailureScreenshots).
     */
    if (this._failureScreenshotOptions && this._mode !== 'on' && context._closesForRecycle && !this.testInfo._isFailure()) {
      const pages = context.pages().filter(page => !(page as any)[this.testInfo._uniqueSymbol]);
      if (!pages.length) {
        return;
      }
      const paths = pages.map(() => this._createTemporaryArtifact(createGuid() + this._extension));
      for (const page of pages) {
        (page as any)[this.testInfo._uniqueSymbol] = true;
      }
      this._temporary.push(...paths);
      context._failureScreenshots = { pages: pages.map(page => page._guid), paths, ...this._failureScreenshotOptions };
      this._awaitingOutcome.push({ browser: context._browser as BrowserImpl, slot: context._recycleSlot });
      return;
    }
    await Promise.all(context.pages().map(page => this._snapshotPage(page, true)));
  }

  private _attach(screenshotPath: string) {
    this.testInfo.attachments.push({ name: this._name, path: screenshotPath, contentType: this._contentType });
  }

  private _createAttachmentPath() {
    const testFailed = this.testInfo._isFailure();
    const index = this._ordinal + 1;
    ++this._ordinal;
    const path = this.testInfo.outputPath(`test-${testFailed ? 'failed' : 'finished'}-${index}${this._extension}`);
    return path;
  }

  private _createTemporaryArtifact(...name: string[]) {
    const file = path.join(this._artifactsRecorder._artifactsDir, ...name);
    return file;
  }

  private async _snapshotPage(page: PageImpl, temporary: boolean) {
    /**
     * Make sure we do not snapshot the same page twice for a single TestInfo,
     * which is reused between beforeAll(s), test and afterAll(s).
     */
    if ((page as any)[this.testInfo._uniqueSymbol]) {
      return;
    }
    (page as any)[this.testInfo._uniqueSymbol] = true;
    try {
      const path = temporary ? this._createTemporaryArtifact(createGuid() + this._extension) : this._createAttachmentPath();
      await this._doSnapshot(page, path);
      if (temporary) {
        this._temporary.push(path);
      } else {
        this._attach(path);
      }
    } catch {
      /** snapshot may fail, just ignore. */
    }
  }

  private get testInfo(): TestInfoImpl {
    return this._artifactsRecorder._testInfo;
  }
}

class ArtifactsRecorder {
  _testInfo!: TestInfoImpl;
  _playwright: PlaywrightImpl;
  _artifactsDir: string;
  private _startedCollectingArtifacts: symbol;

  private _screenshotRecorder: SnapshotRecorder;
  private _pageSnapshot: string | undefined;

  constructor(playwright: PlaywrightImpl, artifactsDir: string, screenshot: ScreenshotOption) {
    this._playwright = playwright;
    this._artifactsDir = artifactsDir;
    const screenshotOptions = typeof screenshot === 'string' ? undefined : screenshot;
    this._startedCollectingArtifacts = Symbol('startedCollectingArtifacts');

    this._screenshotRecorder = new SnapshotRecorder(
      this,
      normalizeScreenshotMode(screenshot),
      'screenshot',
      'image/png',
      '.png',
      async (page, path) => {
        await page._wrapApiCall(
          async () => {
            await page.screenshot({ ...screenshotOptions, timeout: 5000, path, caret: 'initial' });
          },
          { internal: true }
        );
      },
      { fullPage: screenshotOptions?.fullPage, omitBackground: screenshotOptions?.omitBackground }
    );
  }

  async willStartTest(testInfo: TestInfoImpl) {
    this._testInfo = testInfo;
    testInfo._onDidFinishTestFunctionCallbacks.add(() => this.didFinishTestFunction());

    this._screenshotRecorder.fixOrdinal();

    /** Process existing contexts. */
    await Promise.all(
      this._playwright
        ._allContexts()
        .filter(inCurrentLane)
        .map(context => this.didCreateBrowserContext(context))
    );
    const existingApiRequests = Array.from(this._playwright.request._contexts).filter(inCurrentLane);
    await Promise.all(existingApiRequests.map(c => this.didCreateRequestContext(c)));
  }

  async didCreateBrowserContext(context: BrowserContextImpl) {
    await this._startTraceChunkOnContextCreation(context, context.tracing);
    await this._startTraceChunkOnContextCreation(context.request, context.request.tracing);
  }

  async willCloseBrowserContext(context: BrowserContextImpl) {
    await this._stopTracing(context, context.tracing);
    await this._screenshotRecorder.captureTemporary(context);
    await this._takePageSnapshot(context);
  }

  private async _takePageSnapshot(context: BrowserContextImpl) {
    if (process.env.PLAYWRIGHT_NO_COPY_PROMPT) {
      return;
    }
    if (this._testInfo.errors.length === 0) {
      return;
    }
    if (this._testInfo.errors.some(e => e.errorContext)) {
      return;
    }
    if (this._pageSnapshot) {
      return;
    }
    const page = context.pages()[0];
    if (!page) {
      return;
    }

    try {
      /** TODO: maybe capture snapshot when the error is created, so it's from the right page and right time */
      await page._wrapApiCall(
        async () => {
          this._pageSnapshot = await page.ariaSnapshot({ mode: 'ai', timeout: 5000 });
        },
        { internal: true }
      );
    } catch (error) {
      debugLogger.log('error', `failed to capture aria snapshot: ${error}`);
    }
  }

  async didCreateRequestContext(context: APIRequestContextImpl) {
    await this._startTraceChunkOnContextCreation(context, context.tracing);
  }

  async willCloseRequestContext(context: APIRequestContextImpl) {
    await this._stopTracing(context, context.tracing);
  }

  async didFinishTestFunction() {
    await this._screenshotRecorder.maybeCapture();
  }

  async didFinishTest() {
    await this.didFinishTestFunction();

    const leftoverContexts = this._playwright._allContexts().filter(inCurrentLane);
    const leftoverApiRequests = Array.from(this._playwright.request._contexts).filter(inCurrentLane);

    /** Collect traces/screenshots for remaining contexts. */
    await Promise.all(
      leftoverContexts
        .map(async context => {
          await this._stopTracing(context.request, context.request.tracing);
          await this._stopTracing(context, context.tracing);
        })
        .concat(
          leftoverApiRequests.map(async context => {
            await this._stopTracing(context, context.tracing);
          })
        )
    );

    await this._screenshotRecorder.persistTemporary();

    const context = leftoverContexts[0];
    if (context) {
      await this._takePageSnapshot(context);
    }

    if (this._testInfo.errors.length > 0) {
      const hasMatcherAriaSnapshot = this._testInfo.errors.some(e => e.errorContext);
      const errorContextContent = buildErrorContext({
        titlePath: this._testInfo.titlePath,
        location: { file: this._testInfo.file, line: this._testInfo.line, column: this._testInfo.column },
        errors: this._testInfo.errors,
        pageSnapshot: hasMatcherAriaSnapshot ? undefined : this._pageSnapshot,
      });
      if (errorContextContent) {
        const filePath = this._testInfo.outputPath('error-context.md');
        await fs.promises.writeFile(filePath, errorContextContent, 'utf8');
        this._testInfo._attach(
          {
            name: 'error-context',
            contentType: 'text/markdown',
            path: filePath,
          },
          undefined
        );
      }
    }
  }

  private async _startTraceChunkOnContextCreation(channelOwner: ChannelOwner, tracing: Tracing) {
    await channelOwner._wrapApiCall(
      async () => {
        const options = this._testInfo._tracing.traceOptions();
        if (options) {
          const title = this._testInfo._tracing.traceTitle();
          const name = this._testInfo._tracing.generateNextTraceRecordingName();
          if (!(tracing as any)[kTracingStarted]) {
            await tracing.start({ ...options, title, name });
            (tracing as any)[kTracingStarted] = true;
          } else {
            await tracing.startChunk({ title, name });
          }
        } else {
          if ((tracing as any)[kTracingStarted]) {
            (tracing as any)[kTracingStarted] = false;
            await tracing.stop();
          }
        }
      },
      { internal: true }
    );
  }

  private async _stopTracing(channelOwner: ChannelOwner, tracing: Tracing) {
    await channelOwner._wrapApiCall(
      async () => {
        if ((tracing as any)[this._startedCollectingArtifacts]) {
          return;
        }
        (tracing as any)[this._startedCollectingArtifacts] = true;
        if (this._testInfo._tracing.traceOptions() && (tracing as any)[kTracingStarted]) {
          await tracing.stopChunk({ path: this._testInfo._tracing.maybeGenerateNextTraceRecordingPath() });
        }
      },
      { internal: true }
    );
  }
}

async function installScreencastTitleUpdater(
  testInfo: TestInfoImpl,
  context: BrowserContext,
  testAnnotate?: { level?: 'file' | 'title' | 'step'; position?: string; fontSize?: number }
) {
  if (!testAnnotate) {
    return;
  }

  const testTitle = testAnnotate.level === 'file' ? [testInfo.titlePath[0]] : testInfo.titlePath;
  const stepStack: string[] = [];
  const overlays = new Map<Page, { dispose(): Promise<void> }>();
  const position = testAnnotate.position ?? 'top-left';
  const fontSize = testAnnotate.fontSize ?? 14;
  const level = testAnnotate.level ?? 'step';

  const doUpdateOverlay = async () => {
    const parts = level === 'step' ? [...testTitle, ...stepStack] : testTitle;
    const html = createTestOverlay(parts, position, fontSize);
    for (const page of context.pages()) {
      await overlays.get(page)?.dispose();
      overlays.delete(page);
      const disposable = await page.screencast.showOverlay(html);
      overlays.set(page, disposable);
    }
  };
  let lastUpdate = Promise.resolve();
  const updateOverlay = () => {
    const result = lastUpdate.then(doUpdateOverlay);
    lastUpdate = result.catch(() => {});
    return result;
  };
  testInfo._onUserStepBegin = async title => {
    stepStack.push(title);
    await updateOverlay();
  };
  testInfo._onUserStepEnd = async () => {
    stepStack.pop();
    await updateOverlay();
  };

  context.on('page', async () => {
    void updateOverlay();
  });
  await updateOverlay();
}

function createTestOverlay(parts: string[], position: string, fontSize: number) {
  const positionStyles: Record<string, string> = {
    'top-left': 'top: 6px; left: 6px;',
    'top': 'top: 6px; left: 50%; transform: translateX(-50%);',
    'top-right': 'top: 6px; right: 6px;',
    'bottom-left': 'bottom: 6px; left: 6px;',
    'bottom': 'bottom: 6px; left: 50%; transform: translateX(-50%);',
    'bottom-right': 'bottom: 6px; right: 6px;',
  };
  const posStyle = positionStyles[position] ?? positionStyles['top-left'];
  return `<div style="white-space: nowrap; font-size: ${fontSize}px; padding: 3px 6px; background: rgba(0,0,0,0.5); color: white; border-radius: 4px; position: absolute; ${posStyle}">
    ${parts.map(p => `<div>${escapeHTML(p)}</div>`).join('')}
  </div>`;
}

function renderTitle(type: string, method: string, params: Record<string, string> | undefined, title: string | undefined) {
  return renderTitleForCall({ title, type, method, params });
}

function renderSubtitle(type: string, method: string, params: Record<string, string> | undefined) {
  const subtitle = renderSubtitleForCall({ type, method, params });
  return subtitle === undefined ? undefined : truncateParam(subtitle);
}

/**
 * Flashwright: the lanes of a worker process (see config.workersPerProcess) share playwright. The
 * defaults that fixtures set on it are kept per lane, for the calls that lane's tests make.
 */
type PlaywrightDefault = '_defaultLaunchOptions' | '_defaultContextTimeout' | '_defaultContextNavigationTimeout';
const laneDefaults = new WeakSet<PlaywrightImpl>();

function setPlaywrightDefault<K extends PlaywrightDefault>(playwright: PlaywrightImpl, key: K, value: PlaywrightImpl[K]) {
  const lane = globals.currentLane();
  if (!lane) {
    playwright[key] = value;
    return;
  }
  if (!laneDefaults.has(playwright)) {
    laneDefaults.add(playwright);
    for (const name of ['_defaultLaunchOptions', '_defaultContextTimeout', '_defaultContextNavigationTimeout'] as const) {
      let shared = playwright[name];
      Object.defineProperty(playwright, name, {
        configurable: true,
        get: () => {
          const options = globals.currentLane()?.playwrightOptions;
          return options && name in options ? options[name] : shared;
        },
        set: value => (shared = value),
      });
    }
  }
  (lane.playwrightOptions ??= {})[key] = value;
}

/**
 * The browsers that lanes share, by browser and launch options, without where each lane writes its
 * files: the browser writes into the folders of the lane that launched it, which stay until the
 * process exits (see the runner's ProcessHost). Each lane has a slot of its own in it for its
 * recycled context, '' for the first one; a lane that replaces another takes the free slot, and its
 * recycled context with it.
 */
type SharedBrowser = { browser: Promise<BrowserImpl>; slots: Set<number> };
const sharedBrowsers = new Map<string, SharedBrowser>();
const laneSlots = new WeakMap<globals.Lane, string>();

function joinSharedBrowser(lane: globals.Lane, browserName: string, options: LaunchOptions, launch: () => Promise<BrowserImpl>) {
  const rest: LaunchOptions & { tracesDir?: string; artifactsDir?: string } = { ...options };
  delete rest.tracesDir;
  delete rest.artifactsDir;
  const key = JSON.stringify([browserName, rest]);
  let shared = sharedBrowsers.get(key);
  if (!shared) {
    const created: SharedBrowser = {
      slots: new Set(),
      browser: launch().then(
        browser => {
          browser._contextOwner = () => globals.currentLane();
          return browser;
        },
        error => {
          if (sharedBrowsers.get(key) === created) {
            sharedBrowsers.delete(key);
          }
          throw error;
        }
      ),
    };
    shared = created;
    sharedBrowsers.set(key, shared);
  }
  let slot = 0;
  while (shared.slots.has(slot)) {
    slot++;
  }
  shared.slots.add(slot);
  laneSlots.set(lane, slot ? String(slot) : '');
  const joined = shared;
  return {
    browser: joined.browser,
    /** True for the last lane to leave, which then closes or hands over the browser. */
    leave: () => {
      joined.slots.delete(slot);
      laneSlots.delete(lane);
      if (joined.slots.size) {
        return false;
      }
      if (sharedBrowsers.get(key) === joined) {
        sharedBrowsers.delete(key);
      }
      return true;
    },
  };
}

function laneSlot(): string {
  const lane = globals.currentLane();
  return lane ? (laneSlots.get(lane) ?? '') : '';
}

/** Each lane also records the contexts it created, or that its browser has. */
const laneOfContext = new WeakMap<object, globals.Lane | undefined>();

function inCurrentLane(context: BrowserContextImpl | APIRequestContextImpl): boolean {
  const lane = globals.currentLane();
  if (!lane) {
    return true;
  }
  const owner = laneOfContext.get(context) ?? ('browser' in context ? (context._owner ?? laneOfContext.get(context.browser() as object)) : undefined);
  return !owner || owner === lane;
}

function tracing() {
  return (test.info() as TestInfoImpl)._tracing;
}

export const test = _utilityTest.extend<TestFixtures, WorkerFixtures>(playwrightFixtures);

export { defineConfig, mergeTests } from './common';
export { mergeExpects } from './matchers/expect';
