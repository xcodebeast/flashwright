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

type GlobalOptions = {
  browserNameForWorkarounds?: string;
  /** Flashwright: in the utility world, page scripts cannot change what the DOM API returns. */
  isUtilityWorld?: boolean;
  /** Flashwright: no extension can add styles that the page's style sheets do not list. */
  noExtensionStyles?: boolean;
};
let globalOptions: GlobalOptions = {};
export function setGlobalOptions(options: GlobalOptions) {
  globalOptions = options;
}

export function getGlobalOptions(): Readonly<GlobalOptions> {
  return globalOptions;
}

export function isInsideScope(scope: Node, element: Element | undefined): boolean {
  while (element) {
    if (scope.contains(element)) {
      return true;
    }
    element = enclosingShadowHost(element);
  }
  return false;
}

export function enclosingElement(node: Node) {
  /** Node.ELEMENT_NODE = 1 */
  if (node.nodeType === 1) {
    return node as Element;
  }
  return node.parentElement ?? undefined;
}

export function parentElementOrShadowHost(element: Element): Element | undefined {
  if (element.parentElement) {
    return element.parentElement;
  }
  if (!element.parentNode) {
    return;
  }
  /** Node.DOCUMENT_FRAGMENT_NODE = 11 */
  if (element.parentNode.nodeType === 11 && (element.parentNode as ShadowRoot).host) {
    return (element.parentNode as ShadowRoot).host;
  }
}

export function enclosingShadowRootOrDocument(element: Element): Document | ShadowRoot | undefined {
  let node: Node = element;
  while (node.parentNode) {
    node = node.parentNode;
  }
  /** Node.DOCUMENT_FRAGMENT_NODE = 11 */
  /** Node.DOCUMENT_NODE = 9 */
  if (node.nodeType === 11 || node.nodeType === 9) {
    return node as Document | ShadowRoot;
  }
}

function enclosingShadowHost(element: Element): Element | undefined {
  while (element.parentElement) {
    element = element.parentElement;
  }
  return parentElementOrShadowHost(element);
}

/** Assumption: if scope is provided, element must be inside scope's subtree. */
export function closestCrossShadow(element: Element | undefined, css: string, scope?: Document | Element): Element | undefined {
  while (element) {
    const closest = element.closest(css);
    if (scope && closest !== scope && closest?.contains(scope)) {
      return;
    }
    if (closest) {
      return closest;
    }
    element = enclosingShadowHost(element);
  }
}

export function getElementComputedStyle(element: Element, pseudo?: string): CSSStyleDeclaration | undefined {
  const cache = pseudo === '::before' ? cacheStyleBefore : pseudo === '::after' ? cacheStyleAfter : cacheStyle;
  const cached = cache?.get(element);
  if (cached !== undefined || cache?.has(element)) {
    return cached;
  }
  const style =
    element.ownerDocument && element.ownerDocument.defaultView ? element.ownerDocument.defaultView.getComputedStyle(element, pseudo) : undefined;
  cache?.set(element, style);
  return style;
}

/**
 * Flashwright: an accessible name reads the display of each element it visits several times (for
 * whether it is hidden, and for the spaces around its text), and each read computes it again.
 */
export function getElementComputedDisplay(element: Element): string | undefined {
  if (cacheStyleDisplay?.has(element)) {
    return cacheStyleDisplay.get(element);
  }
  const display = getElementComputedStyle(element)?.display;
  cacheStyleDisplay?.set(element, display);
  return display;
}

export function isElementStyleVisibilityVisible(element: Element, style?: CSSStyleDeclaration): boolean {
  const cached = cacheStyleVisibility?.get(element);
  if (cached !== undefined) {
    return cached;
  }
  const result = computeElementStyleVisibilityVisible(element, style);
  cacheStyleVisibility?.set(element, result);
  return result;
}

function computeElementStyleVisibilityVisible(element: Element, style?: CSSStyleDeclaration): boolean {
  style = style ?? getElementComputedStyle(element);
  if (!style) {
    return true;
  }
  /**
   * Element.checkVisibility checks for content-visibility and also looks at
   * styles up the flat tree including user-agent ShadowRoots, such as the
   * details element for example.
   */
  if (!element.checkVisibility() && !isWebKitListBoxOptionVisible(element, style)) {
    return false;
  }
  if (style.visibility !== 'visible') {
    return false;
  }
  return true;
}

export function isListBoxSelect(select: HTMLSelectElement): boolean {
  return select.multiple || select.size > 1;
}

/** WebKit does not create renderers for list box options, so checkVisibility() returns false for them. */
function isWebKitListBoxOptionVisible(element: Element, style: CSSStyleDeclaration): boolean {
  if (globalOptions.browserNameForWorkarounds !== 'webkit' || element.nodeName !== 'OPTION' || style.display === 'none') {
    return false;
  }
  const select = element.closest('select');
  if (!select || !isListBoxSelect(select)) {
    return false;
  }
  for (let e = element.parentElement; e && e !== select; e = e.parentElement) {
    if (getElementComputedStyle(e)?.display === 'none') {
      return false;
    }
  }
  return isElementStyleVisibilityVisible(select);
}

export function computeBox(element: Element) {
  /** Note: this logic should be similar to waitForDisplayedAtStablePosition() to avoid surprises. */
  const style = getElementComputedStyle(element);
  if (!style) {
    return { visible: true, inline: false };
  }
  const cursor = style.cursor;
  if (style.display === 'contents') {
    /** display:contents is not rendered itself, but its child nodes are. */
    for (let child = element.firstChild; child; child = child.nextSibling) {
      /** Node.ELEMENT_NODE = 1 */
      if (child.nodeType === 1 && isElementVisible(child as Element)) {
        return { visible: true, inline: false, cursor };
      }
      /** Node.TEXT_NODE = 3 */
      if (child.nodeType === 3 && isVisibleTextNode(child as Text)) {
        return { visible: true, inline: true, cursor };
      }
    }
    return { visible: false, inline: false, cursor };
  }
  if (!isElementStyleVisibilityVisible(element, style)) {
    return { cursor, visible: false, inline: false };
  }
  const rect = element.getBoundingClientRect();
  return { cursor, visible: rect.width > 0 && rect.height > 0, inline: style.display === 'inline' };
}

export function isElementVisible(element: Element): boolean {
  return computeBox(element).visible;
}

const kTextNodeRange = Symbol('playwrightTextNodeRange');

export function isVisibleTextNode(node: Text) {
  /**
   * https://stackoverflow.com/questions/1461059/is-there-an-equivalent-to-getboundingclientrect-for-text-nodes
   * Reuse a single range per document. Browsers update every live range upon each DOM mutation
   * until the range is garbage collected, so creating a range per text node slows the page down.
   */
  const document = node.ownerDocument as Document & { [kTextNodeRange]?: Range };
  const range = (document[kTextNodeRange] ??= document.createRange());
  range.selectNode(node);
  const rect = range.getBoundingClientRect();
  const result = rect.width > 0 && rect.height > 0;
  /** Collapse the range back to the document, so that it does not retain the node. */
  range.setStart(document, 0);
  range.collapse(true);
  return result;
}

export function elementSafeTagName(element: Element) {
  const tagName = element.tagName;
  if (typeof tagName === 'string') {
    /** Fast path. */
    /**
     * Tag names in html documents are already uppercase. Lowercase names come from
     * svg/mathml elements and from xml/xhtml documents, and they all start with
     * a lowercase letter, so uppercasing can be skipped otherwise.
     */
    const firstCharCode = tagName.charCodeAt(0);
    if (firstCharCode >= 97 && firstCharCode <= 122) {
      return tagName.toUpperCase();
    }
    return tagName;
  }
  /**
   * Named inputs, e.g. <input name=tagName>, will be exposed as fields on the parent <form>
   * and override its properties.
   */
  if (element instanceof HTMLFormElement) {
    return 'FORM';
  }
  /** Elements from the svg namespace do not have uppercase tagName right away. */
  return element.tagName.toUpperCase();
}

/**
 * Flashwright: a browser finds a control's `labels` by walking its whole document, again after any
 * change to the DOM, so asking every control of a page grows with the square of the page: 100 ms
 * for the 1,600 controls of a page, after each render. While the DOM caches are on, the labels of a
 * document are listed once, by the control they label. An element keeps its own `labels` in a shadow
 * tree, where a label of another tree can label it (reference target), and in the main world, where
 * page scripts can change what `labels` and `control` return.
 */
export function getElementLabelElements(element: Element): (ArrayLike<HTMLLabelElement> & Iterable<HTMLLabelElement>) | null | undefined {
  const labels = (element as HTMLInputElement).labels as NodeListOf<HTMLLabelElement> | null | undefined;
  if (!labels || !cacheLabels || !globalOptions.isUtilityWorld) {
    return labels;
  }
  const root = element.getRootNode();
  /** Node.DOCUMENT_NODE = 9 */
  if (root.nodeType !== 9) {
    return labels;
  }
  let labelsByControl = cacheLabels.get(root as Document);
  if (!labelsByControl) {
    labelsByControl = new Map();
    for (const label of (root as Document).querySelectorAll('label')) {
      const control = (label as HTMLLabelElement).control;
      if (!control) {
        continue;
      }
      let controlLabels = labelsByControl.get(control);
      if (!controlLabels) {
        labelsByControl.set(control, (controlLabels = []));
      }
      controlLabels.push(label as HTMLLabelElement);
    }
    cacheLabels.set(root as Document, labelsByControl);
  }
  return labelsByControl.get(element) ?? [];
}

let cacheStyle: Map<Element, CSSStyleDeclaration | undefined> | undefined;
let cacheStyleBefore: Map<Element, CSSStyleDeclaration | undefined> | undefined;
let cacheStyleAfter: Map<Element, CSSStyleDeclaration | undefined> | undefined;
let cacheStyleVisibility: Map<Element, boolean> | undefined;
let cacheStyleDisplay: Map<Element, string | undefined> | undefined;
let cacheLabels: Map<Document, Map<Element, HTMLLabelElement[]>> | undefined;
let cachesCounter = 0;

export function beginDOMCaches() {
  ++cachesCounter;
  cacheStyle ??= new Map();
  cacheStyleBefore ??= new Map();
  cacheStyleAfter ??= new Map();
  cacheStyleVisibility ??= new Map();
  cacheStyleDisplay ??= new Map();
  cacheLabels ??= new Map();
}

export function endDOMCaches() {
  if (!--cachesCounter) {
    cacheStyle = undefined;
    cacheStyleBefore = undefined;
    cacheStyleAfter = undefined;
    cacheStyleVisibility = undefined;
    cacheStyleDisplay = undefined;
    cacheLabels = undefined;
  }
}
