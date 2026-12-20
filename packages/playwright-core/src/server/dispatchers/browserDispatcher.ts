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

import { Browser } from '../browser';
import { BrowserContextDispatcher } from './browserContextDispatcher';
import { CDPSessionDispatcher } from './cdpSessionDispatcher';
import { Dispatcher } from './dispatcher';
import { BrowserContext } from '../browserContext';
import { ArtifactDispatcher } from './artifactDispatcher';
import { nullProgress } from '../progress';

import type { BrowserTypeDispatcher } from './browserTypeDispatcher';
import type { PageDispatcher } from './pageDispatcher';
import type { CRBrowser } from '../chromium/crBrowser';
import type * as channels from '../channels';
import type { Progress } from '../progress';

type BrowserDispatcherOptions = {
  /** Do not allow to close this browser. */
  ignoreStopAndKill?: boolean;
  /** Only expose browser contexts created by this dispatcher. By default, all contexts are exposed. */
  isolateContexts?: boolean;
};

export class BrowserDispatcher extends Dispatcher<Browser, channels.BrowserChannel, BrowserTypeDispatcher> implements channels.BrowserChannel {
  _type_Browser = true;
  private _options: BrowserDispatcherOptions;
  private _isolatedContexts = new Set<BrowserContext>();

  constructor(scope: BrowserTypeDispatcher, browser: Browser, options: BrowserDispatcherOptions = {}) {
    super(scope, browser, 'Browser', { version: browser.version(), name: browser.options.name, browserName: browser.options.browserType });
    this._options = options;

    if (!options.isolateContexts) {
      this.addObjectListener(Browser.Events.Context, (context: BrowserContext) =>
        this._dispatchEvent('context', { context: BrowserContextDispatcher.from(this, context) })
      );
      this.addObjectListener(Browser.Events.Disconnected, () => this._didClose());
      if (browser._defaultContext) {
        this._dispatchEvent('context', { context: BrowserContextDispatcher.from(this, browser._defaultContext) });
      }
      for (const context of browser.contexts()) {
        this._dispatchEvent('context', { context: BrowserContextDispatcher.from(this, context) });
      }
    }
  }

  _didClose() {
    this._dispatchEvent('close');
    this._dispose();
  }

  async newContext(params: channels.BrowserNewContextParams, progress: Progress): Promise<channels.BrowserNewContextResult> {
    if (params.recordVideo && this._object.attribution.playwright.options.isServer) {
      params.recordVideo.dir = undefined;
    }

    if (!this._options.isolateContexts) {
      const context = await this._object.newContext(progress, params);
      const contextDispatcher = BrowserContextDispatcher.from(this, context);
      return { context: contextDispatcher };
    }

    const context = await this._object.newContext(progress, params);
    this._isolatedContexts.add(context);
    context.on(BrowserContext.Events.Close, () => this._isolatedContexts.delete(context));
    const contextDispatcher = BrowserContextDispatcher.from(this, context);
    this._dispatchEvent('context', { context: contextDispatcher });
    return { context: contextDispatcher };
  }

  async newContextForReuse(params: channels.BrowserNewContextForReuseParams, progress: Progress): Promise<channels.BrowserNewContextForReuseResult> {
    const { tabReuse, ...contextParams } = params;
    const context = await this._object.newContextForReuse(progress, contextParams, false, '', tabReuse);
    return { context: this._announceReusedContext(context) };
  }

  async disconnectFromReusedContext(params: channels.BrowserDisconnectFromReusedContextParams, progress: Progress): Promise<void> {
    const context = this._object.contextForReuse();
    const contextDispatcher = context ? this.connection.existingDispatcher<BrowserContextDispatcher>(context) : undefined;
    if (contextDispatcher) {
      await progress.race(contextDispatcher.stopPendingOperations(new Error(params.reason)));
      contextDispatcher._dispose();
    }
  }

  async newContextForRecycle(
    params: channels.BrowserNewContextForRecycleParams,
    progress: Progress
  ): Promise<channels.BrowserNewContextForRecycleResult> {
    const { slot, ...contextParams } = params;
    /** recycle = true */
    const context = await this._object.newContextForReuse(progress, contextParams, true, slot);
    return { context: this._announceReusedContext(context) };
  }

  /** Flashwright: a newly created replacement may already have been announced by Browser.Events.Context. */
  private _announceReusedContext(context: BrowserContext): BrowserContextDispatcher {
    const existing = this.connection.existingDispatcher<BrowserContextDispatcher>(context);
    if (existing) {
      return existing;
    }
    const contextDispatcher = BrowserContextDispatcher.from(this, context);
    this._dispatchEvent('context', { context: contextDispatcher });
    return contextDispatcher;
  }

  async closeRecycledContext(
    params: channels.BrowserCloseRecycledContextParams,
    progress: Progress
  ): Promise<channels.BrowserCloseRecycledContextResult> {
    const context = this._object.contextForReuse(params.slot);
    const firstNavigation = context?.takeFirstNavigation();
    const failureScreenshots = (hold: boolean) => {
      if (!context || !params.failureScreenshots) {
        return;
      }
      const { pages: guids, paths, fullPage, omitBackground } = params.failureScreenshots;
      const pages = context.possiblyUninitializedPages();
      const shots = guids
        .map((guid, index) => ({ page: pages.find(page => page.guid === guid), path: paths[index] }))
        .filter(shot => shot.page && shot.path);
      return context.prepareFailureScreenshots(
        shots.map(shot => shot.page!),
        shots.map(shot => shot.path),
        { fullPage, omitBackground },
        hold
      );
    };
    if (params.failureScreenshots) {
      context?.willPrepareFailureScreenshots();
    }
    try {
      return await this._closeRecycledContext(progress, params, context, firstNavigation, failureScreenshots);
    } finally {
      context?.didPrepareFailureScreenshots();
    }
  }

  private async _closeRecycledContext(
    progress: Progress,
    params: channels.BrowserCloseRecycledContextParams,
    context: BrowserContext | undefined,
    firstNavigation: channels.BrowserCloseRecycledContextResult['firstNavigation'],
    failureScreenshots: (hold: boolean) => Promise<void> | undefined
  ): Promise<channels.BrowserCloseRecycledContextResult> {
    /**
     * A context that cannot be recycled again (e.g. it was paused for debugging) closes now, as it
     * would without recycling. Closing also settles any call that is still waiting on it.
     */
    if (context && !context.canResetForReuse()) {
      await progress.race(failureScreenshots(false) ?? Promise.resolve());
      /** The context dispatcher disposes itself when the context closes. */
      await context.close(progress, { reason: params.reason });
      return { firstNavigation };
    }
    const videos = [context?.endVideos()];
    const contextDispatcher = context ? this.connection.existingDispatcher<BrowserContextDispatcher>(context) : undefined;
    /**
     * As the runner would have before closing the context: before the calls the test left in flight
     * settle, which could still change the pages, and before the dispatcher goes, which can resume a
     * paused clock or dismiss a dialog.
     */
    await progress.race(failureScreenshots(!contextDispatcher?.hasPendingOperations()) ?? Promise.resolve());
    if (contextDispatcher) {
      /**
       * Calls the test left in flight get a moment to settle before they are stopped. A popup they
       * open records until then.
       */
      await progress.race(contextDispatcher.stopPendingOperations(new Error(params.reason), 50));
      videos.push(context?.endVideos());
    }
    contextDispatcher?._dispose();
    for (const video of videos) {
      video?.catch(() => {});
    }
    const recycled = context?.startRecycle();
    if (recycled) {
      await progress.race(recycled);
    }
    /** Like closing a context, which reports a video that could not be recorded. */
    await progress.race(Promise.all(videos));
    return { firstNavigation };
  }

  async settleRecycledScreenshots(params: channels.BrowserSettleRecycledScreenshotsParams, progress: Progress): Promise<void> {
    await progress.race(this._object.contextForReuse(params.slot)?.settleFailureScreenshots(params.failed) ?? Promise.resolve());
  }

  async preloadNextPage(params: channels.BrowserPreloadNextPageParams, progress: Progress): Promise<void> {
    await progress.race(this._object.preloadNextPage(params));
  }

  async close(params: channels.BrowserCloseParams, progress: Progress): Promise<void> {
    if (this._options.ignoreStopAndKill) {
      return;
    }
    await this._object.close(progress, params);
  }

  async killForExit(_params: channels.BrowserKillForExitParams, _progress: Progress): Promise<void> {
    if (this._options.ignoreStopAndKill) {
      return;
    }
    this._object.killForExit();
  }

  async killForTests(_params: channels.BrowserKillForTestsParams, progress: Progress): Promise<void> {
    if (this._options.ignoreStopAndKill) {
      return;
    }
    await this._object.killForTests(progress);
  }

  async defaultUserAgentForTest(): Promise<channels.BrowserDefaultUserAgentForTestResult> {
    return { userAgent: this._object.userAgent() };
  }

  async newBrowserCDPSession(
    _params: channels.BrowserNewBrowserCDPSessionParams,
    progress: Progress
  ): Promise<channels.BrowserNewBrowserCDPSessionResult> {
    /** Note: progress is ignored because this operation is not cancellable and should not block in the browser anyway. */
    if (this._object.options.browserType !== 'chromium') {
      throw new Error(`CDP session is only available in Chromium`);
    }
    const crBrowser = this._object as CRBrowser;
    return { session: new CDPSessionDispatcher(this, await progress.race(crBrowser.newBrowserCDPSession())) };
  }

  async startTracing(params: channels.BrowserStartTracingParams, progress: Progress): Promise<void> {
    /** Note: progress is ignored because this operation is not cancellable and should not block in the browser anyway. */
    if (this._object.options.browserType !== 'chromium') {
      throw new Error(`Tracing is only available in Chromium`);
    }
    const crBrowser = this._object as CRBrowser;
    await progress.race(crBrowser.startTracing(params.page ? (params.page as PageDispatcher)._object : undefined, params));
  }

  async stopTracing(_params: channels.BrowserStopTracingParams, progress: Progress): Promise<channels.BrowserStopTracingResult> {
    /** Note: progress is ignored because this operation is not cancellable and should not block in the browser anyway. */
    if (this._object.options.browserType !== 'chromium') {
      throw new Error(`Tracing is only available in Chromium`);
    }
    const crBrowser = this._object as CRBrowser;
    return { artifact: ArtifactDispatcher.from(this, await progress.race(crBrowser.stopTracing())) };
  }

  async startServer(params: channels.BrowserStartServerParams, progress: Progress): Promise<channels.BrowserStartServerResult> {
    return await this._object.startServer(progress, params.title, params);
  }

  async stopServer(_params: channels.BrowserStopServerParams, progress: Progress): Promise<void> {
    await this._object.stopServer(progress);
  }

  async cleanupContexts() {
    await Promise.all(
      Array.from(this._isolatedContexts).map(context => context.close(nullProgress, { reason: 'Global context cleanup (connection terminated)' }))
    );
  }
}
