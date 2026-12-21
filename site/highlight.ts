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

/** Colors for the few languages the documentation uses, good enough for short examples. */

import { escapeHtml } from './template';

type Rule = [className: string, pattern: RegExp];

const strings = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/;
const typescript: Rule[] = [
  ['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//],
  ['string', strings],
  ['keyword', /\b(?:import|export|default|from|const|let|await|async|return|new|if|type|function|for|of)\b/],
  ['literal', /\b(?:true|false|null|undefined|\d[\d_.]*)\b/],
];
const rulesByLanguage: Record<string, Rule[]> = {
  ts: typescript,
  json: [
    ['keyword', /"[^"\n]*"(?=:)/],
    ['string', strings],
    ['literal', /\b(?:true|false|null|\d[\d.]*)\b/],
  ],
  yaml: [
    ['comment', /#[^\n]*/],
    ['keyword', /(?<=^[ -]*)[\w-]+(?=:)/m],
    ['string', strings],
  ],
  bash: [
    ['comment', /(?<=^|\s)#[^\n]*/m],
    ['string', strings],
    ['keyword', /(?<=\s)--?[\w-]+/],
  ],
  diff: [
    ['added', /^\+[^\n]*/m],
    ['removed', /^-[^\n]*/m],
  ],
  txt: [],
};

export function highlight(language: string, code: string): string {
  const rules = rulesByLanguage[language];
  if (!rules) {
    throw new Error(`No colors for "${language}" code, add it to highlight.ts`);
  }
  if (!rules.length) {
    return escapeHtml(code);
  }
  const flags = rules.some(([, pattern]) => pattern.flags.includes('m')) ? 'gm' : 'g';
  const anyRule = new RegExp(rules.map(([, pattern]) => `(${pattern.source})`).join('|'), flags);
  let html = '';
  let end = 0;
  for (const match of code.matchAll(anyRule)) {
    const [className] = rules[match.slice(1).findIndex(group => group !== undefined)];
    html += escapeHtml(code.slice(end, match.index)) + `<span class="${className}">${escapeHtml(match[0])}</span>`;
    end = match.index + match[0].length;
  }
  return html + escapeHtml(code.slice(end));
}
