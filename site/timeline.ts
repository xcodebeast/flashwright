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
 * Draws `timeline` blocks: who does what, and for how long. A line without a bar is a heading,
 * `Name | step 3 | step 2` is a row whose steps are 3 and 2 units long, `~ 2` is waiting, and a
 * step starting with `*` is highlighted. All rows of a block share one scale.
 */

import { escapeHtml } from './template';

type Step = { label: string; length: number; kind: 'step' | 'wait' | 'highlight' };
type Row = { name: string; steps: Step[] };

export function renderTimeline(source: string): string {
  const lines = source.split('\n').filter(Boolean);
  const rows = lines.filter(isRow).map(parseRow);
  const longest = Math.max(...rows.map(rowLength));
  const html = lines.map(line => (isRow(line) ? renderRow(parseRow(line), longest) : `<p class="timeline-title">${escapeHtml(line)}</p>`));
  return `<div class="timeline" role="img" aria-label="${escapeHtml(describe(lines))}">${html.join('')}</div>`;
}

const isRow = (line: string) => line.includes('|');
const rowLength = (row: Row) => row.steps.reduce((sum, step) => sum + step.length, 0);

function parseRow(line: string): Row {
  const [name, ...steps] = line.split('|').map(part => part.trim());
  return { name, steps: steps.map(parseStep) };
}

function parseStep(step: string): Step {
  const [, mark, label, length] = step.match(/^([~*]?)\s*(.*?)\s*([\d.]+)$/)!;
  return { label, length: +length, kind: mark === '~' ? 'wait' : mark === '*' ? 'highlight' : 'step' };
}

function renderRow(row: Row, longest: number): string {
  const steps = row.steps.map(step => {
    const width = ((step.length / longest) * 100).toFixed(2);
    return `<span class="${step.kind}" style="width:${width}%"><span>${escapeHtml(step.label)}</span></span>`;
  });
  return `<div class="timeline-row"><span class="timeline-name">${escapeHtml(row.name)}</span><span class="timeline-bar">${steps.join('')}</span></div>`;
}

/** The same content for people who can't see the bars. */
function describe(lines: string[]): string {
  const describeStep = (step: Step) => (step.kind === 'wait' ? step.label || 'waiting' : step.label);
  return lines
    .map(line => {
      if (!isRow(line)) {
        return `${line}:`;
      }
      const row = parseRow(line);
      return `${row.name}: ${row.steps.map(describeStep).filter(Boolean).join(', ')}.`;
    })
    .join(' ');
}
