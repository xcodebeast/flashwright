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
 * Flashwright: group only diagnostics that identify the same error at the same source.
 * Use the full error here, before the agent summary truncates long messages.
 */
import { stripAnsiEscapes } from '@isomorphic/stringUtils';
import { formatResultFailure, prepareErrorStack } from './base';

import type { Location, TestCase, TestError } from '../../types/testReporter';
import type { Screen } from './base';

function normalize(text: string) {
  return stripAnsiEscapes(text).replace(/\r\n/g, '\n');
}

function identity(error: TestError): unknown[] {
  const stack = error.stack ? prepareErrorStack(error.stack) : undefined;
  const location = error.location ?? stack?.location;
  return [
    normalize(error.message ?? error.value ?? ''),
    normalize(stack?.message ?? ''),
    location && [location.file, location.line, location.column],
    error.cause && identity(error.cause),
  ];
}

type FailureGroup = {
  location?: Location;
  failureIndices: number[];
  messages: string[];
};

export function groupFailures(screen: Screen, failures: TestCase[]) {
  const groups: FailureGroup[] = [];
  const byCause = new Map<string, FailureGroup>();
  failures.forEach((test, index) => {
    const result = test.results[test.results.length - 1];
    const error = result?.errors.length === 1 ? result.errors[0] : undefined;
    const details =
      error && (result.status === 'failed' || result.status === 'timedOut') ? formatResultFailure(screen, test, result, '    ')[0] : undefined;
    const location = details?.location;
    if (!error || !details || !location?.file || !location.line || !normalize(error.message ?? error.value ?? '').trim()) {
      groups.push({ failureIndices: [index], messages: [] });
      return;
    }
    const key = JSON.stringify([result.status, identity(error)]);
    let group = byCause.get(key);
    if (!group) {
      group = { location, failureIndices: [], messages: [] };
      byCause.set(key, group);
      groups.push(group);
    }
    group.failureIndices.push(index);
    group.messages.push(details.message);
  });
  return groups;
}

/**
 * The helper and its source excerpt can be shared even when its callers differ.
 * Only take complete lines that all members actually printed.
 */
export function splitDiagnostic(diagnostics: string[]) {
  const messages = diagnostics.map(message => normalize(message).split('\n'));
  const first = messages[0];
  let end = 0;
  while (end < first.length && messages.every(lines => lines[end] === first[end])) {
    ++end;
  }
  return {
    common: first.slice(0, end).join('\n'),
    individual: messages.map(lines => lines.slice(end).join('\n')),
  };
}
