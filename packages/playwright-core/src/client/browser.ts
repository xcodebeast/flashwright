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

import { Artifact } from './artifact';
import { BrowserContext, prepareBrowserContextParams } from './browserContext';
import { CDPSession } from './cdpSession';
import { ChannelOwner } from './channelOwner';
import { isTargetClosedError } from './errors';
import { Events } from './events';
import { mkdirIfNeeded } from './fileUtils';
import { kNoTimeout } from './timeoutSettings';

import type { BrowserType } from './browserType';
import type { Page } from './page';
import type { BrowserContextOptions, LaunchOptions, Logger } from './types';
import type * as api from '../../types/types';
import type * as channels from './channels';

/** Flashwright: marks a newContext()/close() call made by the test runner for a recycled context. */
const kRecycleContext = Symbol.for('flashwright.recycleContext');

export class Browser extends ChannelOwner<channels.BrowserChannel> implements api.Browser {
  readonly _contexts = new Set<BrowserContext>();
  private _isConnected = true;
  private _closedPromise: Promise<void>;
  _shouldCloseConnectionOnClose = false;
  _browserType!: BrowserType;
  private _options: LaunchOptions = {};
  readonly _name: string;
  readonly _browserName: 'chromium' | 'webkit' | 'firefox';
  private _path: string | undefined;
  _closeReason: string | undefined;
  /** Flashwright: the protocol parameters of the last recycled context created in this browser. */
  _lastRecycleParams: channels.BrowserNewContextForRecycleParams | undefined;
  /**
   * Flashwright: the test runner's workers that share a browser each see the contexts they created:
   * returns who calls, and contexts() lists what that caller created (and contexts nobody owns).
   */
  _contextOwner: (() => unknown) | undefined;

  static from(browser: channels.BrowserChannel): Browser {
    return (browser as any)._object;
  }

  constructor(parent: ChannelOwner, type: string, guid: string, initializer: channels.BrowserInitializer) {
    super(parent, type, guid, initializer);
    this._name = initializer.name;
    this._browserName = initializer.browserName;
    this._channel.on('context', ({ context }) => this._didCreateContext(BrowserContext.from(context)));
    this._channel.on('close', () => this._didClose());
    this._closedPromise = new Promise(f => this.once(Events.Browser.Disconnected, f));
  }

  browserType(): BrowserType {
    return this._browserType;
  }

  async newContext(options: BrowserContextOptions = {}): Promise<BrowserContext> {
    /**
     * Flashwright: the test runner asks for a recycled context through the public method, so the
     * call is logged, traced and reported exactly like creating a new context.
     * The value is the slot of the worker it is for, when the workers of a process share their
     * browser (see the server's Browser.newContextForReuse).
     */
    const recycle = (options as any)[kRecycleContext];
    if (recycle) {
      const rest = { ...options };
      delete (rest as any)[kRecycleContext];
      return await this._innerNewContext(rest, true, typeof recycle === 'string' ? recycle : '');
    }
    return await this._innerNewContext(options, false);
  }

  /** Flashwright: `tabReuse` is the test runner's tab reuse (see the server's BrowserContext.preventReuse). */
  async _newContextForReuse(options: BrowserContextOptions = {}, tabReuse?: boolean): Promise<BrowserContext> {
    return await this._innerNewContext(options, true, undefined, tabReuse);
  }

  /**
   * Flashwright: the test runner's preloadPages option (see the server's pagePreload.ts).
   * Flashwright: see BrowserContext._failureScreenshots.
   */
  async _settleRecycledScreenshots(slot: string | undefined, failed: boolean) {
    await this._channel.settleRecycledScreenshots({ slot, failed }, kNoTimeout);
  }

  async _preloadNextPage(params: channels.BrowserPreloadNextPageParams) {
    await this._channel.preloadNextPage(params, kNoTimeout);
  }

  async _disconnectFromReusedContext(reason: string) {
    const context = [...this._contexts].find(context => context._forReuse);
    if (!context) {
      return;
    }
    await this._instrumentation.runBeforeCloseBrowserContext(context);
    for (const page of context.pages()) {
      page._onClose();
    }
    context._onClose();
    await this._channel.disconnectFromReusedContext({ reason }, kNoTimeout);
  }

  async _innerNewContext(
    userOptions: BrowserContextOptions = {},
    forReuse: boolean,
    recycleSlot?: string,
    tabReuse?: boolean
  ): Promise<BrowserContext> {
    const options = this._browserType._playwright.selectors._withSelectorOptions(userOptions);
    await this._instrumentation.runBeforeCreateBrowserContext(options);
    const contextOptions = await prepareBrowserContextParams(options);
    const recycle = recycleSlot !== undefined;
    if (recycle) {
      this._lastRecycleParams = contextOptions;
    }
    const response = recycle
      ? await this._channel.newContextForRecycle({ ...contextOptions, slot: recycleSlot || undefined }, kNoTimeout)
      : forReuse
        ? await this._channel.newContextForReuse(tabReuse ? { ...contextOptions, tabReuse } : contextOptions, kNoTimeout)
        : await this._channel.newContext(contextOptions, kNoTimeout);
    const context = BrowserContext.from(response.context);
    if (forReuse) {
      context._forReuse = true;
    }
    if (recycle) {
      context._recycleSlot = recycleSlot || undefined;
    }
    context._owner = this._contextOwner?.();
    if (options.logger) {
      context._logger = options.logger;
    }
    await context._initializeHarFromOptions(options.recordHar);
    await this._instrumentation.runAfterCreateBrowserContext(context);
    return context;
  }

  _connectToBrowserType(browserType: BrowserType, browserOptions: LaunchOptions, logger: Logger | undefined) {
    /**
     * Note: when using connect(), `browserType` is different from `this._parent`.
     * This is why browser type is not wired up in the constructor,
     * and instead this separate method is called later on.
     */
    this._browserType = browserType;
    this._options = browserOptions;
    this._logger = logger;
    for (const context of this._contexts) {
      this._setupBrowserContext(context);
    }
  }

  private _didCreateContext(context: BrowserContext) {
    context._browser = this;
    this._contexts.add(context);
    /**
     * Note: when connecting to a browser, initial contexts arrive before `browserType` is set,
     * and will be configured later in `_connectToBrowserType`.
     */
    if (this._browserType) {
      this._setupBrowserContext(context);
    }
    this.emit(Events.Browser.Context, context);
  }

  private _setupBrowserContext(context: BrowserContext) {
    context._logger = this._logger;
    context.tracing._tracesDir = this._options.tracesDir;
    context.request.tracing._tracesDir = this._options.tracesDir;
    this._browserType._contexts.add(context);
    this._browserType._playwright.selectors._contextsForSelectors.add(context);
    context.setDefaultTimeout(this._browserType._playwright._defaultContextTimeout);
    context.setDefaultNavigationTimeout(this._browserType._playwright._defaultContextNavigationTimeout);
  }

  contexts(): BrowserContext[] {
    const contexts = [...this._contexts];
    if (!this._contextOwner) {
      return contexts;
    }
    const owner = this._contextOwner();
    return contexts.filter(context => context._owner === undefined || context._owner === owner);
  }

  version(): string {
    return this._initializer.version;
  }

  async bind(
    title: string,
    options: { workspaceDir?: string; metadata?: Record<string, any>; host?: string; port?: number } = {}
  ): Promise<{ endpoint: string }> {
    const { endpoint } = await this._channel.startServer({ title, ...options }, kNoTimeout);
    return { endpoint };
  }

  async unbind(): Promise<void> {
    await this._channel.stopServer({}, kNoTimeout);
  }

  async newPage(options: BrowserContextOptions = {}): Promise<Page> {
    return await this._wrapApiCall(
      async () => {
        const context = await this.newContext(options);
        const page = await context.newPage();
        page._ownedContext = context;
        context._ownerPage = page;
        return page;
      },
      { title: 'Create page' }
    );
  }

  isConnected(): boolean {
    return this._isConnected;
  }

  async newBrowserCDPSession(): Promise<api.CDPSession> {
    return CDPSession.from((await this._channel.newBrowserCDPSession({}, kNoTimeout)).session);
  }

  async startTracing(page?: Page, options: { path?: string; screenshots?: boolean; categories?: string[] } = {}) {
    this._path = options.path;
    await this._channel.startTracing({ ...options, page: page ? page._channel : undefined }, kNoTimeout);
  }

  async stopTracing(): Promise<Buffer> {
    const artifact = Artifact.from((await this._channel.stopTracing({}, kNoTimeout)).artifact);
    const buffer = await artifact.readIntoBuffer();
    await artifact.delete();
    if (this._path) {
      await mkdirIfNeeded(this._path);
      await fs.promises.writeFile(this._path, buffer);
      this._path = undefined;
    }
    return buffer;
  }

  async [Symbol.asyncDispose]() {
    await this.close();
  }

  /**
   * Flashwright: the test runner ends the browser it launched for a worker this way once no context
   * is left open. Contexts write their traces, videos and HARs when they close, so nothing in the
   * browser needs its graceful shutdown, which would only delay the worker's exit.
   */
  async _killForExit(reason: string): Promise<void> {
    if (this._shouldCloseConnectionOnClose) {
      return await this.close({ reason });
    }
    this._closeReason = reason;
    await this._wrapApiCall(() => this._channel.killForExit({}, kNoTimeout), { internal: true });
  }

  async close(options: { reason?: string } = {}): Promise<void> {
    this._closeReason = options.reason;
    try {
      if (this._shouldCloseConnectionOnClose) {
        this._connection.close();
      } else {
        await this._channel.close(options, kNoTimeout);
      }
      await this._closedPromise;
    } catch (e) {
      if (isTargetClosedError(e)) {
        return;
      }
      throw e;
    }
  }

  _didClose() {
    this._isConnected = false;
    this.emit(Events.Browser.Disconnected, this);
  }
}
