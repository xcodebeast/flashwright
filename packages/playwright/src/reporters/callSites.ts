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
 * Flashwright: the calls that terminal reporters list after a run (common/discouragedCalls.ts and
 * common/nearMisses.ts) also go into the blob report, so that merge-reports lists those of all
 * shards. Files are stored relative to the root directory, which differs between machines.
 */

import path from 'path';

import { discouragedCalls, nearMisses } from '../common';

import type { BlobReportMetadata } from '../isomorphic/teleReceiver';

type CallSites = NonNullable<BlobReportMetadata['callSites']>;

export function exportCallSites(rootDir: string): CallSites | undefined {
  const portable = <T extends { file: string }>(site: T) => ({ ...site, file: path.relative(rootDir, site.file).split(path.sep).join('/') });
  const discouraged = discouragedCalls.discouragedCallSites().map(portable);
  const misses = nearMisses.nearMissSites().map(portable);
  return discouraged.length || misses.length ? { discouraged, nearMisses: misses } : undefined;
}

export function importCallSites(rootDir: string, reports: { metadata: BlobReportMetadata }[]) {
  const local = <T extends { file: string }>(site: T) => ({ ...site, file: path.resolve(rootDir, site.file) });
  for (const { metadata } of reports) {
    metadata.callSites?.discouraged.forEach(site => discouragedCalls.addDiscouragedCallSite(local(site)));
    metadata.callSites?.nearMisses.forEach(site => nearMisses.addNearMissSite(local(site)));
  }
}
