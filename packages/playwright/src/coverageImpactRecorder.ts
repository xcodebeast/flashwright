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
 * Flashwright: records V8 function coverage on Chromium pages when --record-coverage is enabled,
 * maps script offsets back to repo-relative source files and function line ranges using source maps
 * (or direct local file resolution when no source map is served), and sends the result to the runner
 * when the test passes. Any error here is ignored so recording never fails a test.
 */

import childProcess from 'child_process';
import fs from 'fs';
import path from 'path';

import { toPosixPath } from '@utils/fileUtils';

import type { CDPSession } from 'playwright-core';
import type { BrowserContext as BrowserContextImpl } from '../../playwright-core/src/client/browserContext';
import type { Page as PageImpl } from '../../playwright-core/src/client/page';
import type { FileCoverageSummary, FunctionLineRange, TestCoverageRecord } from './common/coverageImpact';
import type { TestInfoImpl } from './worker/testInfo';

type ScriptMeta = {
  scriptId: string;
  url: string;
  sourceMapURL?: string;
};

type PageCoverageState = {
  page: PageImpl;
  cdp: CDPSession;
  scripts: Map<string, ScriptMeta>;
  capturing: Promise<void>;
  capturedAny: boolean;
  closed: boolean;
};

type RawSourceMap = {
  version: number;
  sources: (string | null)[];
  sourceRoot?: string;
  mappings: string;
};

type DecodedSegment = {
  genCol: number;
  sourceIndex: number;
  origLine: number;
  origCol: number;
};

type DecodedSourceMap = {
  sources: (string | null)[];
  sourceRoot: string;
  lines: DecodedSegment[][];
};

type CoverageRange = {
  startOffset: number;
  endOffset: number;
  count: number;
};

type FunctionCoverage = {
  functionName: string;
  ranges: CoverageRange[];
};

type ScriptCoverage = {
  scriptId: string;
  url: string;
  functions: FunctionCoverage[];
};

const kBase64Chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const kBase64Lookup = new Int8Array(128).fill(-1);
for (let i = 0; i < kBase64Chars.length; i++) {
  kBase64Lookup[kBase64Chars.charCodeAt(i)] = i;
}

/** Worker-lifetime caches to avoid re-fetching source maps and re-statting paths across tests. */
const sourceMapCache = new Map<string, Promise<DecodedSourceMap | null>>();
const gitRootCache = new Map<string, string>();
const resolvedPathCache = new Map<string, string | null>();

function getGitRoot(cwd: string): string {
  const cached = gitRootCache.get(cwd);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const root = childProcess.execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf-8', stdio: 'pipe', cwd }).trim();
    const resolved = root || cwd;
    gitRootCache.set(cwd, resolved);
    return resolved;
  } catch {
    gitRootCache.set(cwd, cwd);
    return cwd;
  }
}

export class CoverageImpactRecorder {
  private _testInfo: TestInfoImpl;
  private _gitRoot: string;
  private _configDir: string;
  private _contexts = new Set<BrowserContextImpl>();
  private _pages = new Map<PageImpl, Promise<PageCoverageState | undefined>>();
  private _browser = 'chromium';
  private _incomplete = false;
  private _files = new Map<string, { all: Set<string>; executed: Set<string> }>();
  private _onPageListeners = new Map<BrowserContextImpl, (page: PageImpl) => void>();

  constructor(testInfo: TestInfoImpl) {
    this._testInfo = testInfo;
    this._configDir = testInfo.config.configFile ? path.dirname(testInfo.config.configFile) : testInfo.config.rootDir;
    this._gitRoot = getGitRoot(this._configDir);
  }

  didCreateBrowserContext(context: BrowserContextImpl) {
    if (this._contexts.has(context)) {
      return;
    }
    this._contexts.add(context);
    const browserName = context.browser()?.browserType().name();
    if (browserName) {
      this._browser = browserName;
    }
    if (browserName && browserName !== 'chromium') {
      this._incomplete = true;
      return;
    }
    for (const page of context.pages() as PageImpl[]) {
      this._attachPage(context, page);
    }
    const listener = (page: PageImpl) => this._attachPage(context, page);
    this._onPageListeners.set(context, listener);
    context.on('page', listener);
  }

  async waitForPage(context: BrowserContextImpl, page: PageImpl) {
    if (!this._pages.has(page)) {
      this._attachPage(context, page);
    }
    const pending = this._pages.get(page);
    if (pending) {
      await pending;
    }
  }

  async willCloseBrowserContext(context: BrowserContextImpl) {
    const listener = this._onPageListeners.get(context);
    if (listener) {
      context.off('page', listener);
      this._onPageListeners.delete(context);
    }
    const pages = context.pages() as PageImpl[];
    await Promise.all(pages.map(page => this._finalizePage(page)));
  }

  async finish(): Promise<TestCoverageRecord | undefined> {
    await Promise.all([...this._pages.keys()].map(page => this._finalizePage(page)));
    for (const [context, listener] of this._onPageListeners) {
      context.off('page', listener);
    }
    this._onPageListeners.clear();

    if (this._testInfo.status !== 'passed' || this._testInfo.expectedStatus !== 'passed') {
      return undefined;
    }

    const files: Record<string, FileCoverageSummary> = {};
    for (const [filePath, entry] of [...this._files.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      files[filePath] = {
        allFunctions: parseSortedRanges(entry.all),
        executedFunctions: parseSortedRanges(entry.executed),
      };
    }

    return {
      browser: this._browser,
      incomplete: this._incomplete,
      files,
    };
  }

  private _attachPage(context: BrowserContextImpl, page: PageImpl) {
    if (this._pages.has(page)) {
      return;
    }
    const startPromise = this._startPageCoverage(context, page);
    this._pages.set(page, startPromise);
  }

  private async _startPageCoverage(context: BrowserContextImpl, page: PageImpl): Promise<PageCoverageState | undefined> {
    try {
      const cdp = await context.newCDPSession(page);
      const state: PageCoverageState = {
        page,
        cdp,
        scripts: new Map(),
        capturing: Promise.resolve(),
        capturedAny: false,
        closed: false,
      };
      cdp.on('Debugger.scriptParsed', (event: { scriptId: string; url: string; sourceMapURL?: string }) => {
        if (event.url && !isIgnoredScriptUrl(event.url)) {
          state.scripts.set(event.scriptId, {
            scriptId: event.scriptId,
            url: event.url,
            sourceMapURL: event.sourceMapURL || undefined,
          });
        }
      });
      /** Capture coverage before full navigations clear the outgoing execution context. */
      cdp.on('Page.frameRequestedNavigation', () => {
        this._queueCapture(state);
      });
      cdp.on('Page.frameStartedLoading', () => {
        this._queueCapture(state);
      });
      page.on('close', () => {
        this._queueCapture(state);
      });
      await Promise.all([
        cdp.send('Page.enable'),
        cdp.send('Profiler.enable'),
        cdp.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false }),
        cdp.send('Debugger.enable'),
        cdp.send('Debugger.setSkipAllPauses', { skip: true }),
      ]);
      /**
       * If the page already navigated away from about:blank before coverage started
       * (e.g. a non-fixture context.newPage() followed immediately by goto), we may
       * have missed scripts, so mark this test incomplete for conservative selection.
       */
      const currentUrl = page.url();
      if (currentUrl && currentUrl !== 'about:blank') {
        this._incomplete = true;
      }
      return state;
    } catch {
      this._incomplete = true;
      return undefined;
    }
  }

  private _queueCapture(state: PageCoverageState) {
    if (state.closed) {
      return;
    }
    state.capturing = state.capturing.then(() => this._captureState(state)).catch(() => {});
  }

  private async _finalizePage(page: PageImpl) {
    const pending = this._pages.get(page);
    if (!pending) {
      return;
    }
    this._pages.delete(page);
    const state = await pending;
    if (!state || state.closed) {
      return;
    }
    await state.capturing;
    await this._captureState(state);
    state.closed = true;
    try {
      await Promise.all([
        state.cdp.send('Profiler.stopPreciseCoverage').catch(() => {}),
        state.cdp.send('Profiler.disable').catch(() => {}),
        state.cdp.send('Debugger.disable').catch(() => {}),
      ]);
      await state.cdp.detach().catch(() => {});
    } catch {}
  }

  private async _captureState(state: PageCoverageState) {
    if (state.closed) {
      return;
    }
    let result: ScriptCoverage[];
    try {
      const response = (await state.cdp.send('Profiler.takePreciseCoverage')) as { result: ScriptCoverage[] };
      result = response.result;
      state.capturedAny = true;
    } catch {
      if (!state.closed && !state.page.isClosed() && !state.capturedAny) {
        this._incomplete = true;
      }
      return;
    }

    for (const script of result) {
      const url = script.url || state.scripts.get(script.scriptId)?.url;
      if (!url || isIgnoredScriptUrl(url)) {
        continue;
      }
      const meta = state.scripts.get(script.scriptId);
      let source: string | undefined;
      try {
        const res = (await state.cdp.send('Debugger.getScriptSource', { scriptId: script.scriptId })) as { scriptSource?: string };
        source = res.scriptSource;
      } catch {
        source = undefined;
      }
      if (!source) {
        this._incomplete = true;
        continue;
      }
      await this._processScriptCoverage(url, meta?.sourceMapURL, source, script.functions);
    }
  }

  private async _processScriptCoverage(url: string, sourceMapURL: string | undefined, source: string, functions: FunctionCoverage[]) {
    const lineStarts = computeLineStarts(source);
    const resolvedMapURL = sourceMapURL || extractSourceMappingURL(source);
    const decodedMap = resolvedMapURL ? await loadSourceMap(url, resolvedMapURL, this._gitRoot) : null;

    if (decodedMap) {
      this._mapWithSourceMap(url, source.length, lineStarts, decodedMap, functions);
      return;
    }
    if (resolvedMapURL) {
      /** Script declared a source map that could not be loaded: fall back conservatively. */
      this._incomplete = true;
      return;
    }

    const directFile = resolveUrlToRepoFile(url, this._gitRoot, this._configDir);
    if (!directFile) {
      this._incomplete = true;
      return;
    }

    const entry = this._ensureFileEntry(directFile);
    for (const fn of functions) {
      const span = functionSpan(fn);
      if (!span) {
        continue;
      }
      if (isTopLevelScriptWrapper(fn.functionName, span.startOffset, span.endOffset, source.length)) {
        continue;
      }
      const startLine = offsetToPosition(lineStarts, span.startOffset).line + 1;
      const endLine = Math.max(startLine, offsetToPosition(lineStarts, Math.max(span.startOffset, span.endOffset - 1)).line + 1);
      const key = `${startLine}:${endLine}`;
      entry.all.add(key);
      if (span.executed) {
        entry.executed.add(key);
      }
    }
  }

  private _mapWithSourceMap(
    scriptUrl: string,
    sourceLength: number,
    lineStarts: number[],
    sourceMap: DecodedSourceMap,
    functions: FunctionCoverage[]
  ) {
    const mappedSources: (string | null)[] = sourceMap.sources.map(src =>
      src ? resolveSourceMapPath(src, sourceMap.sourceRoot, scriptUrl, this._gitRoot, this._configDir) : null
    );
    let mappedAnySource = false;
    for (const relPath of mappedSources) {
      if (relPath) {
        this._ensureFileEntry(relPath);
        mappedAnySource = true;
      }
    }
    if (!mappedAnySource) {
      this._incomplete = true;
      return;
    }

    for (const fn of functions) {
      const span = functionSpan(fn);
      if (!span) {
        continue;
      }
      if (isTopLevelScriptWrapper(fn.functionName, span.startOffset, span.endOffset, sourceLength)) {
        continue;
      }
      const startPos = offsetToPosition(lineStarts, span.startOffset);
      const endPos = offsetToPosition(lineStarts, Math.max(span.startOffset, span.endOffset - 1));
      const startMapped = lookupSourceMapPosition(sourceMap, startPos.line, startPos.column);
      if (!startMapped) {
        continue;
      }
      const relPath = mappedSources[startMapped.sourceIndex];
      if (!relPath) {
        continue;
      }
      const origStartLine = startMapped.origLine + 1;
      let origEndLine = origStartLine;
      const endMapped = lookupSourceMapPosition(sourceMap, endPos.line, endPos.column);
      if (endMapped && endMapped.sourceIndex === startMapped.sourceIndex) {
        origEndLine = Math.max(origStartLine, endMapped.origLine + 1);
      } else {
        origEndLine = findLastOriginalLineInSpan(sourceMap, startPos.line, endPos.line, startMapped.sourceIndex, origStartLine);
      }
      const entry = this._ensureFileEntry(relPath);
      const key = `${origStartLine}:${origEndLine}`;
      entry.all.add(key);
      if (span.executed) {
        entry.executed.add(key);
      }
    }
  }

  private _ensureFileEntry(relPath: string) {
    let entry = this._files.get(relPath);
    if (!entry) {
      entry = { all: new Set(), executed: new Set() };
      this._files.set(relPath, entry);
    }
    return entry;
  }
}

function isIgnoredScriptUrl(url: string): boolean {
  return (
    !url ||
    url.startsWith('about:') ||
    url.startsWith('chrome:') ||
    url.startsWith('chrome-extension:') ||
    url.startsWith('devtools:') ||
    url.startsWith('data:') ||
    url.startsWith('blob:') ||
    url.startsWith('__playwright')
  );
}

function functionSpan(fn: FunctionCoverage): { startOffset: number; endOffset: number; executed: boolean } | undefined {
  if (!fn.ranges.length) {
    return undefined;
  }
  let startOffset = fn.ranges[0].startOffset;
  let endOffset = fn.ranges[0].endOffset;
  let executed = fn.ranges[0].count > 0;
  for (let i = 1; i < fn.ranges.length; i++) {
    const r = fn.ranges[i];
    if (r.startOffset < startOffset) {
      startOffset = r.startOffset;
    }
    if (r.endOffset > endOffset) {
      endOffset = r.endOffset;
    }
    if (r.count > 0) {
      executed = true;
    }
  }
  return { startOffset, endOffset, executed };
}

function isTopLevelScriptWrapper(functionName: string, startOffset: number, endOffset: number, sourceLength: number): boolean {
  return functionName === '' && startOffset === 0 && endOffset >= Math.max(0, sourceLength - 1);
}

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToPosition(lineStarts: number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return { line: lo, column: Math.max(0, offset - lineStarts[lo]) };
}

function extractSourceMappingURL(source: string): string | undefined {
  const tail = source.length > 4096 ? source.slice(-4096) : source;
  const match = /\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/.exec(tail);
  return match?.[1];
}

async function loadSourceMap(scriptUrl: string, sourceMapURL: string, gitRoot: string): Promise<DecodedSourceMap | null> {
  if (sourceMapURL.startsWith('data:')) {
    return parseDataUrlSourceMap(sourceMapURL);
  }
  const cacheKey = `${scriptUrl}\0${sourceMapURL}`;
  let pending = sourceMapCache.get(cacheKey);
  if (!pending) {
    pending = fetchAndDecodeSourceMap(scriptUrl, sourceMapURL, gitRoot);
    sourceMapCache.set(cacheKey, pending);
  }
  return await pending;
}

function parseDataUrlSourceMap(dataUrl: string): DecodedSourceMap | null {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) {
      return null;
    }
    const header = dataUrl.slice(0, comma);
    const payload = dataUrl.slice(comma + 1);
    const text = header.includes(';base64') ? Buffer.from(payload, 'base64').toString('utf8') : decodeURIComponent(payload);
    return decodeSourceMap(JSON.parse(text) as RawSourceMap);
  } catch {
    return null;
  }
}

async function fetchAndDecodeSourceMap(scriptUrl: string, sourceMapURL: string, gitRoot: string): Promise<DecodedSourceMap | null> {
  try {
    if (sourceMapURL.startsWith('file://') || path.isAbsolute(sourceMapURL)) {
      const filePath = sourceMapURL.startsWith('file://') ? decodeURIComponent(new URL(sourceMapURL).pathname) : sourceMapURL;
      const text = await fs.promises.readFile(filePath, 'utf8');
      return decodeSourceMap(JSON.parse(text) as RawSourceMap);
    }
    if (scriptUrl.startsWith('file://')) {
      const scriptDir = path.dirname(decodeURIComponent(new URL(scriptUrl).pathname));
      const mapPath = path.resolve(scriptDir, sourceMapURL);
      const text = await fs.promises.readFile(mapPath, 'utf8');
      return decodeSourceMap(JSON.parse(text) as RawSourceMap);
    }
    const resolved = new URL(sourceMapURL, scriptUrl).toString();
    if (resolved.startsWith('http://') || resolved.startsWith('https://')) {
      const response = await fetch(resolved, { signal: AbortSignal.timeout(3000) });
      if (!response.ok) {
        return null;
      }
      const raw = (await response.json()) as RawSourceMap;
      return decodeSourceMap(raw);
    }
    const localPath = path.resolve(gitRoot, sourceMapURL);
    const text = await fs.promises.readFile(localPath, 'utf8');
    return decodeSourceMap(JSON.parse(text) as RawSourceMap);
  } catch {
    return null;
  }
}

function decodeSourceMap(raw: RawSourceMap): DecodedSourceMap | null {
  if (!raw || raw.version !== 3 || typeof raw.mappings !== 'string' || !Array.isArray(raw.sources)) {
    return null;
  }
  const lines: DecodedSegment[][] = [];
  let sourceIndex = 0;
  let origLine = 0;
  let origCol = 0;

  const rawLines = raw.mappings.split(';');
  for (const rawLine of rawLines) {
    const segments: DecodedSegment[] = [];
    let genCol = 0;
    let i = 0;
    while (i < rawLine.length) {
      if (rawLine.charCodeAt(i) === 44) {
        i++;
        continue;
      }
      const c = decodeVlq(rawLine, i);
      genCol += c.value;
      i = c.next;
      if (i < rawLine.length && rawLine.charCodeAt(i) !== 44) {
        const s = decodeVlq(rawLine, i);
        sourceIndex += s.value;
        i = s.next;
        const l = decodeVlq(rawLine, i);
        origLine += l.value;
        i = l.next;
        const oc = decodeVlq(rawLine, i);
        origCol += oc.value;
        i = oc.next;
        if (i < rawLine.length && rawLine.charCodeAt(i) !== 44) {
          const n = decodeVlq(rawLine, i);
          i = n.next;
        }
        segments.push({ genCol, sourceIndex, origLine, origCol });
      }
    }
    lines.push(segments);
  }
  return {
    sources: raw.sources,
    sourceRoot: raw.sourceRoot || '',
    lines,
  };
}

function decodeVlq(str: string, index: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let i = index;
  while (i < str.length) {
    const code = str.charCodeAt(i++);
    const digit = code < 128 ? kBase64Lookup[code] : -1;
    if (digit < 0) {
      break;
    }
    result += (digit & 31) << shift;
    shift += 5;
    if ((digit & 32) === 0) {
      break;
    }
  }
  const negative = (result & 1) === 1;
  const magnitude = result >> 1;
  return { value: negative ? -magnitude : magnitude, next: i };
}

function lookupSourceMapPosition(sourceMap: DecodedSourceMap, genLine: number, genCol: number): DecodedSegment | undefined {
  if (genLine < 0 || genLine >= sourceMap.lines.length) {
    return undefined;
  }
  const segments = sourceMap.lines[genLine];
  if (!segments.length) {
    return undefined;
  }
  let lo = 0;
  let hi = segments.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].genCol <= genCol) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? segments[best] : segments[0];
}

function findLastOriginalLineInSpan(
  sourceMap: DecodedSourceMap,
  genStartLine: number,
  genEndLine: number,
  sourceIndex: number,
  fallbackLine: number
): number {
  let maxLine = fallbackLine;
  const limit = Math.min(genEndLine, sourceMap.lines.length - 1);
  for (let line = Math.max(0, genStartLine); line <= limit; line++) {
    for (const seg of sourceMap.lines[line]) {
      if (seg.sourceIndex === sourceIndex) {
        const oneBased = seg.origLine + 1;
        if (oneBased > maxLine) {
          maxLine = oneBased;
        }
      }
    }
  }
  return maxLine;
}

function resolveSourceMapPath(source: string, sourceRoot: string, scriptUrl: string, gitRoot: string, configDir: string): string | null {
  const combined =
    sourceRoot && !source.startsWith('http://') && !source.startsWith('https://') && !source.startsWith('file://')
      ? `${sourceRoot.replace(/\/$/, '')}/${source.replace(/^\//, '')}`
      : source;
  const cacheKey = `sm\0${gitRoot}\0${configDir}\0${scriptUrl}\0${combined}`;
  if (resolvedPathCache.has(cacheKey)) {
    return resolvedPathCache.get(cacheKey)!;
  }
  const resolved = computeSourceMapRepoPath(combined, scriptUrl, gitRoot, configDir);
  resolvedPathCache.set(cacheKey, resolved);
  return resolved;
}

function computeSourceMapRepoPath(rawSource: string, scriptUrl: string, gitRoot: string, configDir: string): string | null {
  let cleaned = rawSource.split('?')[0].split('#')[0];
  if (!cleaned || cleaned.includes('\0') || cleaned.startsWith('<')) {
    return null;
  }
  cleaned = cleaned.replace(/^webpack:\/\/[^/]*\//, '').replace(/^vite:\/\/[^/]*\//, '');
  if (cleaned.includes('node_modules/') || cleaned.startsWith('webpack/') || cleaned.startsWith('@vite/')) {
    return null;
  }

  const candidates: string[] = [];
  if (cleaned.startsWith('file://')) {
    try {
      candidates.push(decodeURIComponent(new URL(cleaned).pathname));
    } catch {}
  } else if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
    try {
      const pathname = decodeURIComponent(new URL(cleaned).pathname).replace(/^\/+/, '');
      candidates.push(path.resolve(gitRoot, pathname));
      candidates.push(path.resolve(configDir, pathname));
    } catch {}
  } else if (path.isAbsolute(cleaned)) {
    candidates.push(cleaned);
    candidates.push(path.resolve(gitRoot, cleaned.replace(/^\/+/, '')));
    candidates.push(path.resolve(configDir, cleaned.replace(/^\/+/, '')));
  } else {
    candidates.push(path.resolve(gitRoot, cleaned));
    candidates.push(path.resolve(configDir, cleaned));
    if (scriptUrl.startsWith('file://')) {
      try {
        const scriptDir = path.dirname(decodeURIComponent(new URL(scriptUrl).pathname));
        candidates.push(path.resolve(scriptDir, cleaned));
      } catch {}
    } else if (scriptUrl.startsWith('http://') || scriptUrl.startsWith('https://')) {
      try {
        const scriptPath = decodeURIComponent(new URL(scriptUrl).pathname).replace(/^\/+/, '');
        const scriptDir = path.dirname(scriptPath);
        candidates.push(path.resolve(gitRoot, scriptDir, cleaned));
        candidates.push(path.resolve(configDir, scriptDir, cleaned));
      } catch {}
    }
  }

  for (const candidate of candidates) {
    const rel = toRepoRelativeIfExists(candidate, gitRoot);
    if (rel) {
      return rel;
    }
  }
  return null;
}

function resolveUrlToRepoFile(scriptUrl: string, gitRoot: string, configDir: string): string | null {
  const cacheKey = `url\0${gitRoot}\0${configDir}\0${scriptUrl}`;
  if (resolvedPathCache.has(cacheKey)) {
    return resolvedPathCache.get(cacheKey)!;
  }
  let resolved: string | null = null;
  try {
    const parsed = new URL(scriptUrl);
    if (parsed.protocol === 'file:') {
      resolved = toRepoRelativeIfExists(decodeURIComponent(parsed.pathname), gitRoot);
    } else if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const pathname = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
      if (pathname && !pathname.includes('node_modules/')) {
        resolved =
          toRepoRelativeIfExists(path.resolve(gitRoot, pathname), gitRoot) ?? toRepoRelativeIfExists(path.resolve(configDir, pathname), gitRoot);
      }
    }
  } catch {}
  resolvedPathCache.set(cacheKey, resolved);
  return resolved;
}

function toRepoRelativeIfExists(absPath: string, gitRoot: string): string | null {
  const normalized = path.resolve(absPath);
  const rel = path.relative(gitRoot, normalized);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  const posix = toPosixPath(rel);
  if (posix.includes('node_modules/')) {
    return null;
  }
  if (!fs.statSync(normalized, { throwIfNoEntry: false })?.isFile()) {
    return null;
  }
  return posix;
}

function parseSortedRanges(keys: Set<string>): FunctionLineRange[] {
  const ranges: FunctionLineRange[] = [];
  for (const key of keys) {
    const sep = key.indexOf(':');
    ranges.push([Number(key.slice(0, sep)), Number(key.slice(sep + 1))]);
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return ranges;
}
