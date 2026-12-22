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

import * as diff from 'diff';

/**
 * Flashwright: what an action changed on the page, for `--snapshot-mode=diff`. An agent that has
 * read the previous snapshot doesn't have to read a whole new one after every click. A changed line
 * comes with the lines it is nested in, which tell where on the page it is.
 */
export type SnapshotChanges = 'none' | 'too many' | string[];

/** Past this, reading the snapshot itself is cheaper than putting the changes together. */
const kMaxChangedPart = 0.5;
const kSmallDiffLength = 500;
/** Comparing takes the square of this: 1000 takes about 45 ms, a page of 7000 new lines took 2 seconds. */
const kMaxChangedLines = 1000;

type Line = { mark: ' ' | '+' | '-'; text: string; shown: boolean };

export function snapshotChanges(before: string, after: string): SnapshotChanges {
  if (before === after) {
    return 'none';
  }
  const maxLength = Math.max(after.length * kMaxChangedPart, kSmallDiffLength);
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const parts = diff.diffArrays(beforeLines, afterLines, { maxEditLength: kMaxChangedLines });
  if (!parts) {
    return 'too many';
  }

  const lines: Line[] = parts.flatMap(part => {
    const mark = part.added ? '+' : part.removed ? '-' : ' ';
    return part.value.map(text => ({ mark, text, shown: mark !== ' ' }) as Line);
  });
  /** Going up from each changed line, so that a parent is found before the lines above it. */
  const wanted: { '+': number; '-': number } = { '+': 0, '-': 0 };
  for (const line of [...lines].reverse()) {
    const indent = line.text.length - line.text.trimStart().length;
    const isParentOf = (mark: '+' | '-') => (line.mark === ' ' || line.mark === mark) && indent < wanted[mark];
    const parentOf = (['+', '-'] as const).filter(isParentOf);
    if (parentOf.length) {
      line.shown = true;
    }
    for (const mark of parentOf) {
      wanted[mark] = indent;
    }
    if (line.mark !== ' ') {
      wanted[line.mark] = Math.max(wanted[line.mark], indent);
    }
  }
  const result = lines.filter(line => line.shown).map(line => `${line.mark} ${line.text}`);
  return result.join('\n').length > maxLength ? 'too many' : result;
}
