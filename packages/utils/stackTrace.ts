/**
 * The MIT License (MIT)
 * Modifications copyright (c) Microsoft Corporation.
 *
 * Copyright (c) 2016-2023 Isaac Z. Schlueter i@izs.me, James Talmage james@talmage.io (github.com/jamestalmage), and
 * Contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 * Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import path from 'path';

import { setRaceCallSiteCapture } from '@isomorphic/manualPromise';

import { getAsBooleanFromENV } from './env';
import { isUnderTest } from './debug';

export type RawStack = string[];

export type StackFrame = {
  file: string;
  line: number;
  column: number;
  function?: string;
};

/**
 * Flashwright: formats the call sites of stacks captured by captureRawStack(). The test runner
 * installs one that source-maps only transformed test files, instead of letting a global
 * prepareStackTrace map every frame of the stack captured for each API call and step.
 */
let rawStackFormatter: ((error: Error, callSites: NodeJS.CallSite[]) => string) | undefined;

export function setRawStackFormatter(formatter: typeof rawStackFormatter) {
  rawStackFormatter = formatter;
}

/**
 * Flashwright: errors created ahead of time for calls that rarely fail (a pending protocol call,
 * an operation's timeout, a race against a closing scope) only record where the call was made, to
 * debug Playwright itself: a failed API call shows the stack of its caller instead. They keep Node's
 * default depth where internal stack frames are shown (PWDEBUGIMPL, Playwright's own tests) and
 * have no frames elsewhere, since even a shallow stack on every protocol call adds up.
 */
export function withShallowStack<T>(create: () => T): T {
  const stackTraceLimit = Error.stackTraceLimit;
  const limit = showInternalStackFrames() || isUnderTest() ? 10 : 0;
  if (stackTraceLimit <= limit) {
    return create();
  }
  Error.stackTraceLimit = limit;
  try {
    return create();
  } finally {
    Error.stackTraceLimit = stackTraceLimit;
  }
}

setRaceCallSiteCapture(() => withShallowStack(() => new Error()));

export type CallSiteFormatter = (error: Error, callSites: NodeJS.CallSite[]) => string;

const nodeCallSiteFormatter: CallSiteFormatter = (error, callSites) => [String(error), ...callSites.map(callSite => `    at ${callSite}`)].join('\n');

/**
 * Flashwright: formats call sites as captureRawStack() would, for code that formats only some
 * frames of a stack. Undefined when frames can only be formatted with the whole stack: another
 * prepareStackTrace is installed, or Node maps frames with source maps.
 */
export function callSiteFormatter(): CallSiteFormatter | undefined {
  if (rawStackFormatter) {
    return rawStackFormatter;
  }
  if (!Error.prepareStackTrace && !process.sourceMapsEnabled) {
    return nodeCallSiteFormatter;
  }
}

/** The file parseStackFrame() reads from a formatted call site, or undefined if it drops the frame. */
export function callSiteFile(error: Error, callSite: NodeJS.CallSite, format: CallSiteFormatter): string | undefined {
  const fileName = callSite.getFileName();
  if (!fileName) {
    /** Native code and eval are rare: parse them as formatted. */
    return parseStackFrame(format(error, [callSite]).split('\n')[1] ?? '')?.file || undefined;
  }
  if (!showInternalStackFrames() && (fileName.startsWith('internal') || fileName.startsWith('node:'))) {
    return undefined;
  }
  return fileURLToPath(fileName);
}

export function captureRawStack(): RawStack {
  const stackTraceLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50;
  const prepareStackTrace = Error.prepareStackTrace;
  if (rawStackFormatter) {
    Error.prepareStackTrace = rawStackFormatter;
  }
  const error = new Error();
  const stack = error.stack || '';
  Error.prepareStackTrace = prepareStackTrace;
  Error.stackTraceLimit = stackTraceLimit;
  return stack.split('\n');
}

export function parseStackFrame(text: string): StackFrame | null {
  const match = text && text.match(re);
  if (!match) {
    return null;
  }

  let fname = match[2];
  let file = match[7];
  if (!file) {
    return null;
  }
  if (!showInternalStackFrames() && (file.startsWith('internal') || file.startsWith('node:'))) {
    return null;
  }

  const line = match[8];
  const column = match[9];
  const closeParen = match[11] === ')';

  const frame: StackFrame = {
    file: '',
    line: 0,
    column: 0,
  };

  if (line) {
    frame.line = Number(line);
  }

  if (column) {
    frame.column = Number(column);
  }

  if (closeParen && file) {
    /**
     * make sure parens are balanced
     * if we have a file like "asdf) [as foo] (xyz.js", then odds are
     * that the fname should be += " (asdf) [as foo]" and the file
     * should be just "xyz.js"
     * walk backwards from the end to find the last unbalanced (
     */
    let closes = 0;
    for (let i = file.length - 1; i > 0; i--) {
      if (file.charAt(i) === ')') {
        closes++;
      } else if (file.charAt(i) === '(' && file.charAt(i - 1) === ' ') {
        closes--;
        if (closes === -1 && file.charAt(i - 1) === ' ') {
          const before = file.slice(0, i - 1);
          const after = file.slice(i + 1);
          file = after;
          fname += ` (${before}`;
          break;
        }
      }
    }
  }

  if (fname) {
    const methodMatch = fname.match(methodRe);
    if (methodMatch) {
      fname = methodMatch[1];
    }
  }

  if (file) {
    if (file.startsWith('file://')) {
      file = fileURLToPath(file);
    }
    frame.file = file;
  }

  if (fname) {
    frame.function = fname;
  }

  return frame;
}

export function rewriteErrorMessage<E extends Error>(e: E, newMessage: string): E {
  const lines: string[] = (e.stack?.split('\n') || []).filter(l => l.startsWith('    at '));
  e.message = newMessage;
  const errorTitle = `${e.name}: ${e.message}`;
  /**
   * Flashwright: a stack without frames, as errors made ahead of time often have (see
   * withShallowStack), gets the new message too.
   */
  if (lines.length) {
    e.stack = `${errorTitle}\n${lines.join('\n')}`;
  } else if (e.stack) {
    e.stack = errorTitle;
  }
  return e;
}

export function stringifyStackFrames(frames: StackFrame[]): string[] {
  const stackLines: string[] = [];
  for (const frame of frames) {
    if (frame.function) {
      stackLines.push(`    at ${frame.function} (${frame.file}:${frame.line}:${frame.column})`);
    } else {
      stackLines.push(`    at ${frame.file}:${frame.line}:${frame.column}`);
    }
  }
  return stackLines;
}

export function splitErrorMessage(message: string): { name: string; message: string } {
  const separationIdx = message.indexOf(':');
  return {
    name: separationIdx !== -1 ? message.slice(0, separationIdx) : '',
    message: separationIdx !== -1 && separationIdx + 2 <= message.length ? message.substring(separationIdx + 2) : message,
  };
}

export function parseErrorStack(stack: string): {
  message: string;
  stackLines: string[];
  location?: StackFrame;
} {
  const lines = stack.split('\n');
  let firstStackLine = lines.findIndex(line => line.startsWith('    at '));
  if (firstStackLine === -1) {
    firstStackLine = lines.length;
  }
  const message = lines.slice(0, firstStackLine).join('\n');
  const stackLines = lines.slice(firstStackLine);
  let location: StackFrame | undefined;
  for (const line of stackLines) {
    const frame = parseStackFrame(line);
    if (!frame || !frame.file) {
      continue;
    }
    if (belongsToNodeModules(frame.file)) {
      continue;
    }
    location = { file: frame.file, column: frame.column || 0, line: frame.line || 0 };
    break;
  }
  return { message, stackLines, location };
}

function belongsToNodeModules(file: string) {
  return file.includes(`${path.sep}node_modules${path.sep}`);
}

export function filterStackFile(file: string) {
  if (_showInternalStackFrames) {
    return true;
  }
  if (!!_coreDir && file.startsWith(_coreDir)) {
    return false;
  }
  if (_boxedStackPrefixes.some(prefix => file.startsWith(prefix))) {
    return false;
  }
  if (isUnderTest() && file.match(/[/\\]packages[/\\](playwright|playwright-core|utils|isomorphic|injected)[/\\]/)) {
    return false;
  }
  if (isUnderTest() && file.match(/[/\\]playwright[^/\\]*[/\\]node_modules[/\\]/)) {
    return false;
  }
  return true;
}

export function filteredStackTrace(rawStack: RawStack): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const line of rawStack) {
    const frame = parseStackFrame(line);
    if (!frame || !frame.file) {
      continue;
    }
    if (!filterStackFile(frame.file)) {
      continue;
    }
    frames.push(frame);
  }
  return frames;
}

/**
 * Flashwright: filteredStackTrace(captureRawStack()), without formatting and parsing the frames
 * that it drops. The stacks captured for the steps the test runner creates itself have nothing but
 * such frames: Playwright's own.
 */
export function captureFilteredStackTrace(): StackFrame[] {
  const formatter = rawStackFormatter;
  if (!formatter) {
    return filteredStackTrace(captureRawStack());
  }
  const stackTraceLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50;
  const prepareStackTrace = Error.prepareStackTrace;
  Error.prepareStackTrace = (error, callSites) => {
    const kept = callSites.filter(callSite => {
      const fileName = callSite.getFileName();
      return !fileName || filterStackFile(fileURLToPath(fileName));
    });
    return kept.length ? formatter(error, kept) : '';
  };
  const stack = new Error().stack || '';
  Error.prepareStackTrace = prepareStackTrace;
  Error.stackTraceLimit = stackTraceLimit;
  return stack ? filteredStackTrace(stack.split('\n')) : [];
}

const re = new RegExp(
  '^' +
    /** Sometimes we strip out the '    at' because it's noisy */
    '(?:\\s*at )?' +
    /** $1 = ctor if 'new' */
    '(?:(new) )?' +
    /**
     * $2 = function name (can be literally anything)
     * May contain method at the end as [as xyz]
     */
    '(?:(.*?) \\()?' +
    /**
     * (eval at <anonymous> (file.js:1:1),
     * $3 = eval origin
     * $4:$5:$6 are eval file/line/col, but not normally reported
     */
    '(?:eval at ([^ ]+) \\((.+?):(\\d+):(\\d+)\\), )?' +
    /**
     * file:line:col
     * $7:$8:$9
     * $10 = 'native' if native
     */
    '(?:(.+?):(\\d+):(\\d+)|(native))' +
    /**
     * maybe close the paren, then end
     * if $11 is ), then we only allow balanced parens in the filename
     * any imbalance is placed on the fname.  This is a heuristic, and
     * bound to be incorrect in some edge cases.  The bet is that
     * having weird characters in method names is more common than
     * having weird characters in filenames, which seems reasonable.
     */
    '(\\)?)$'
);

const methodRe = /^(.*?) \[as (.*?)\]$/;

function fileURLToPath(fileUrl: string): string {
  if (!fileUrl.startsWith('file://')) {
    return fileUrl;
  }

  let filePath = decodeURIComponent(fileUrl.slice(7));
  if (filePath.startsWith('/') && /^[a-zA-Z]:/.test(filePath.slice(1))) {
    filePath = filePath.slice(1);
  }

  return filePath.replace(/\//g, path.sep);
}

let _coreDir: string | undefined;
let _boxedStackPrefixes: string[] = [];

export function setCoreDir(dir: string | undefined) {
  _coreDir = dir;
}

export function coreDir(): string | undefined {
  return _coreDir;
}

export function setBoxedStackPrefixes(prefixes: string[]) {
  _boxedStackPrefixes = prefixes;
}

const _showInternalStackFrames = getAsBooleanFromENV('PWDEBUGIMPL');
export function showInternalStackFrames(): boolean {
  return _showInternalStackFrames;
}
