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

import { ManualPromise } from '@isomorphic/manualPromise';
import { monotonicTime } from '@isomorphic/time';
import type * as playwright from '../../..';
import type { Tab } from './tab';

export async function waitForCompletion<R>(tab: Tab, callback: () => Promise<R>): Promise<R> {
  const settleMs = tab.context.config.timeouts?.settle ?? 500;
  if (tab.context.config.timeouts?.adaptiveSettle) {
    return await waitForAdaptiveCompletion(tab, callback, settleMs);
  }
  const requests: playwright.Request[] = [];

  const requestListener = (request: playwright.Request) => requests.push(request);
  const disposeListeners = () => {
    tab.page.off('request', requestListener);
  };
  tab.page.on('request', requestListener);

  let result: R;
  try {
    result = await callback();
    await tab.waitForTimeout(settleMs);
  } finally {
    disposeListeners();
  }

  const requestedNavigation = requests.some(request => request.isNavigationRequest());
  if (requestedNavigation) {
    await tab.page
      .mainFrame()
      .waitForLoadState('load', { timeout: 10000 })
      .catch(() => {});
    return result;
  }

  const promises: Promise<any>[] = [];
  for (const request of requests) {
    if (['document', 'stylesheet', 'script', 'xhr', 'fetch'].includes(request.resourceType())) {
      promises.push(
        request
          .response()
          .then(r => r?.finished())
          .catch(() => {})
      );
    } else {
      promises.push(request.response().catch(() => {}));
    }
  }
  const timeout = new Promise<void>(resolve => setTimeout(resolve, 5000));
  await Promise.race([Promise.all(promises), timeout]);
  if (requests.length) {
    await tab.waitForTimeout(settleMs);
  }

  return result;
}

/**
 * Flashwright: observe requests from the start of the action, but charge only the time after
 * it returns. A request started during a quiet window invalidates that window, even if it also
 * finishes in it. The host timer bounds page-side timers when the page clock is paused.
 */
async function waitForAdaptiveCompletion<R>(tab: Tab, callback: () => Promise<R>, settleMs: number): Promise<R> {
  const pending = new Set<playwright.Request>();
  let drained: ManualPromise | undefined;
  let requestCount = 0;
  let navigation = false;
  const started = (request: playwright.Request) => {
    pending.add(request);
    ++requestCount;
    navigation ||= request.isNavigationRequest();
  };
  const finished = (request: playwright.Request) => {
    if (pending.delete(request) && !pending.size) {
      drained?.resolve();
    }
  };
  tab.page.on('request', started);
  tab.page.on('requestfinished', finished);
  tab.page.on('requestfailed', finished);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await callback();
    const deadline = monotonicTime() + settleMs;
    const expired = new ManualPromise();
    timer = setTimeout(() => expired.resolve(), settleMs);
    while (!expired.isDone() && monotonicTime() < deadline) {
      if (pending.size) {
        drained = new ManualPromise();
        await Promise.race([drained, expired]);
        continue;
      }
      const remaining = Math.max(1, Math.ceil(deadline - monotonicTime()));
      if (navigation) {
        navigation = false;
        const loaded = tab.page
          .mainFrame()
          .waitForLoadState('load', { timeout: remaining })
          .catch(() => {});
        await Promise.race([loaded, expired]);
        continue;
      }
      const beforeQuiet = requestCount;
      await Promise.race([tab.waitForQuiet(remaining), expired]);
      if (beforeQuiet === requestCount) {
        break;
      }
    }
    return result;
  } finally {
    clearTimeout(timer);
    tab.page.off('request', started);
    tab.page.off('requestfinished', finished);
    tab.page.off('requestfailed', finished);
  }
}

export function eventWaiter<T>(page: playwright.Page, event: string, timeout: number): { promise: Promise<T | undefined>; abort: () => void } {
  const disposables: (() => void)[] = [];

  const eventPromise = new Promise<T | undefined>((resolve, _reject) => {
    // eslint-disable-next-line no-restricted-syntax
    page.on(event as any, resolve as any);
    // eslint-disable-next-line no-restricted-syntax
    disposables.push(() => page.off(event as any, resolve as any));
  });

  let abort: () => void;
  const abortPromise = new Promise<T | undefined>((resolve, _reject) => {
    abort = () => resolve(undefined);
  });

  const timeoutPromise = new Promise<T | undefined>(f => {
    const timeoutId = setTimeout(() => f(undefined), timeout);
    disposables.push(() => clearTimeout(timeoutId));
  });

  return {
    promise: Promise.race([eventPromise, abortPromise, timeoutPromise]).finally(() => disposables.forEach(dispose => dispose())),
    abort: abort!,
  };
}
