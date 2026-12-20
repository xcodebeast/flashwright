/**
 * Copyright 2019 Google Inc. All rights reserved.
 * Modifications copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { parseSelector, visitAllSelectorParts } from '@isomorphic/selectorParser';

import type { ScreenshotOptions } from './screenshotter';
import type { ParsedSelector } from '@isomorphic/selectorParser';

type Masks = NonNullable<ScreenshotOptions['mask']>;

/**
 * Flashwright: only batch selectors that can be queried directly against one isolated
 * document. Frame traversal, locator policy and custom engines need callOnSelector.
 */
export async function tryBatchScreenshotMasks(masks: Masks, color: string): Promise<boolean> {
  const { frame } = masks[0];
  if (masks.some(mask => mask.frame !== frame)) {
    return false;
  }
  const { browserContext, delegate } = frame._page;
  if (delegate.noUtilityWorld?.() || browserContext._options.locatorPolicy === 'test-id') {
    return false;
  }

  const registry = browserContext.selectors();
  const selectors: ParsedSelector[] = [];
  for (const { selector } of masks) {
    /**
     * Resolve frame boundaries before validating engines. A missing iframe means
     * the selector inside it is never evaluated.
     */
    const parsed = parseSelector(selector);
    let canBatch = true;
    visitAllSelectorParts(parsed, part => {
      if (part.name === 'internal:control' || part.name === 'aria-ref' || registry._engines.has(part.name)) {
        canBatch = false;
      }
    });
    if (!canBatch || registry.parseSelector(parsed, false).world !== 'utility') {
      return false;
    }
    selectors.push(parsed);
  }

  /**
   * Adding a mask rebuilds all previous highlights. Collect every match before
   * drawing, including duplicates since mask colors can be translucent.
   */
  const context = await frame.utilityContext();
  const injected = await context.injectedScript();
  await injected.evaluate(
    (injected, { selectors, color }) => {
      const elements: Element[] = [];
      for (const selector of selectors) {
        const matches = injected.querySelectorAll(selector, document);
        injected.checkDeprecatedSelectorUsage(selector, matches);
        for (const match of matches) {
          elements.push(match);
        }
      }
      if (elements.length) {
        injected.addMaskedElements(elements, color);
      }
    },
    { selectors, color }
  );
  return true;
}
