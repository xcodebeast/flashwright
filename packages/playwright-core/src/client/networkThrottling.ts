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

/** Flashwright: the networkThrottling option, with its named connections. */

import type * as channels from './channels';

export type NetworkThrottling = 'slow-3g' | 'fast-3g' | { latency?: number; downloadKbps?: number; uploadKbps?: number };

type NetworkConditions = NonNullable<channels.BrowserNewContextParams['networkThrottling']>;

/** The connections of the same name in Chrome DevTools. */
const connections: { [name: string]: NetworkConditions } = {
  'slow-3g': { latency: 2000, downloadKbps: 400, uploadKbps: 400 },
  'fast-3g': { latency: 562.5, downloadKbps: 1440, uploadKbps: 675 },
};

export function toNetworkThrottlingProtocol(throttling: NetworkThrottling | null | undefined): NetworkConditions | undefined {
  if (throttling === null || throttling === undefined) {
    return undefined;
  }
  if (typeof throttling === 'string') {
    if (!Object.hasOwn(connections, throttling)) {
      const names = Object.keys(connections).map(name => `"${name}"`);
      throw new Error(`networkThrottling: unknown connection "${throttling}", expected ${names.join(', ')} or an object`);
    }
    return connections[throttling];
  }
  const { latency, downloadKbps, uploadKbps } = throttling;
  if (latency !== undefined && !(latency >= 0)) {
    throw new Error(`networkThrottling.latency must be a number of milliseconds, got ${latency}`);
  }
  for (const [name, kbps] of Object.entries({ downloadKbps, uploadKbps })) {
    if (kbps !== undefined && !(kbps > 0)) {
      throw new Error(`networkThrottling.${name} must be a positive number, got ${kbps}. Use setOffline() to cut the connection.`);
    }
  }
  return { latency, downloadKbps, uploadKbps };
}
