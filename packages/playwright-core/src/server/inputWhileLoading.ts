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

import { Page } from './page';

import type { Frame } from './frames';
import type { CallMetadata, SdkObject } from './instrumentation';

/**
 * Flashwright: notes whether a call acted on a document whose scripts were still loading. Until
 * DOMContentLoaded, deferred and module scripts have not all run, so an app that attaches its
 * listeners in them misses the input. The test runner lists these calls (config.reportNearMisses).
 */
export function noteInputWhileLoading(metadata: CallMetadata, sdkObject: SdkObject) {
  if (metadata.params?.trial) {
    return;
  }
  if (!(sdkObject instanceof Page)) {
    /** Every attempt of an action on an element comes here: the last one is the one that acts. */
    metadata.inputWhileLoading = !!sdkObject.attribution.frame && isLoadingScripts(sdkObject.attribution.frame);
  } else if (metadata.type === 'Page') {
    /** page.mouse and page.keyboard. The input that an element's action sends was noted above. */
    metadata.inputWhileLoading ||= isLoadingScripts(sdkObject.mainFrame());
  }
}

function isLoadingScripts(frame: Frame): boolean {
  if (frame._firedLifecycleEvents.has('domcontentloaded')) {
    return false;
  }
  return [...frame._inflightRequests].some(request => ['document', 'script'].includes(request.resourceType()));
}
