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

/** The pages of the documentation, in reading order. Each name is a file in docs/. */
export const navigation = [
  { title: 'Start here', pages: ['index', 'differences'] },
  {
    title: 'Faster runs',
    pages: ['isolation', 'waiting', 'scheduling', 'loading-less', 'sharding', 'warm-session', 'gpu'],
  },
  {
    title: 'Writing tests',
    pages: ['test-options', 'web-servers', 'slow-networks', 'locator-policy', 'web-security', 'snapshots'],
  },
  { title: 'Fixing tests', pages: ['locator-hints', 'slow-calls', 'near-misses', 'watch', 'doctor', 'codemod'] },
  { title: 'Videos and agents', pages: ['videos', 'agents'] },
  { title: 'Reference', pages: ['options'] },
];
