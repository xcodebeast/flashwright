/**
 * Copyright Microsoft Corporation. All rights reserved.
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

import util from 'util';

import { serializeCompilationCache } from '../transform/compilationCache';

import type { ConfigLocation, FullConfigInternal } from './config';
import type { ReporterDescription, TestInfoError, TestStatus, TestAnnotation } from '../../types/test';
import type { SerializedCompilationCache } from '../transform/compilationCache';

export type ConfigCLIOverrides = {
  argv?: string[];
  debug?: 'inspector' | 'cli';
  failOnFlakyTests?: boolean;
  forbidOnly?: boolean;
  fullyParallel?: boolean;
  globalTimeout?: number;
  maxFailures?: number;
  narratedVideo?: { mode?: 'off' | 'on' | 'demo'; zoom?: boolean; captions?: boolean; voice?: false };
  outputDir?: string;
  pause?: boolean;
  quiet?: boolean;
  /** Flashwright: record V8 function coverage per test for --only-changed app-code selection. */
  recordCoverage?: boolean;
  repeatEach?: number;
  retries?: number;
  reporter?: ReporterDescription[];
  additionalReporters?: ReporterDescription[];
  shard?: { current: number; total: number };
  shuffle?: string;
  testOrder?: 'longest-first' | 'file';
  timeout?: number;
  workersPerProcess?: number;
  tsconfig?: string;
  ignoreSnapshots?: boolean;
  updateSnapshots?: 'all' | 'changed' | 'missing' | 'none' | 'default';
  updateSourceMethod?: 'overwrite' | 'patch' | '3way';
  workers?: number | string;
  projects?: { name: string; use?: any }[];
  use?: any;
};

export type SerializedConfig = {
  location: ConfigLocation;
  configCLIOverrides: ConfigCLIOverrides;
  compilationCache?: SerializedCompilationCache;
  metadata?: string;
};

export type ProcessInitParams = {
  timeOrigin: number;
  /** Set when the process was started ahead of time and must adopt the runner's final environment. */
  env?: Record<string, string | undefined>;
  cwd?: string;
};

export type WorkerInitParams = {
  workerIndex: number;
  parallelIndex: number;
  repeatEachIndex: number;
  projectId: string;
  config: SerializedConfig;
  artifactsDir: string;
  pauseOnError: boolean;
  pauseAtEnd: boolean;
  /** Flashwright: the worker runs tests that gpu: 'auto' moved to the GPU (see the runner's gpuRouting.ts). */
  gpu?: boolean;
  /** Flashwright: the worker's tests compare screenshots, in Chromium (see the runner's browserRouting.ts). */
  chromium?: boolean;
};

export type TestBeginPayload = {
  testId: string;
  /** milliseconds since unix epoch */
  startWallTime: number;
};

export type AttachmentPayload = {
  testId: string;
  name: string;
  path?: string;
  body?: string;
  contentType: string;
  stepId?: string;
};

export type TestInfoErrorPayload = {
  message?: string;
  stack?: string;
  value?: string;
  cause?: TestInfoErrorPayload;
};

export type TestPausedPayload = {
  testId: string;
  errors: TestInfoErrorPayload[];
  status: TestStatus;
};

export type ResumePayload = {};

export type CustomMessageRequestPayload = {
  testId: string;
  request: any;
};

export type CustomMessageResponsePayload = {
  response: any;
  error?: TestInfoErrorPayload;
};

export type TestEndPayload = {
  testId: string;
  duration: number;
  status: TestStatus;
  errors: TestInfoErrorPayload[];
  hasNonRetriableError: boolean;
  expectedStatus: TestStatus;
  annotations: TestAnnotation[];
  timeout: number;
  /** Flashwright: see pruneSnapshots.ts. */
  usedSnapshotPaths?: string[];
  /** Flashwright: see acceptSnapshots.ts. */
  snapshotsToAccept?: { expected: string; actual: string }[];
  /** Flashwright: the folder with this attempt's recording (see narratedVideo.ts). */
  narratedVideoRecording?: string;
};

export type StepBeginPayload = {
  testId: string;
  stepId: string;
  parentStepId: string | undefined;
  title: string;
  subtitle?: string;
  category: string;
  params?: Record<string, any>;
  /** milliseconds since unix epoch */
  wallTime: number;
  location?: { file: string; line: number; column: number };
};

export type StepEndPayload = {
  testId: string;
  stepId: string;
  /** milliseconds since unix epoch */
  wallTime: number;
  error?: TestInfoErrorPayload;
  suggestedRebaseline?: string;
  annotations: TestAnnotation[];
};

export type TestEntry = {
  testId: string;
  retry: number;
  planAnnotations: TestAnnotation[];
};

export type RunPayload = {
  file: string;
  entries: TestEntry[];
  /** Flashwright: the test the worker will probably run after this group (see preloadPages). */
  nextTestId?: string;
};

export type DonePayload = {
  fatalErrors: TestInfoErrorPayload[];
  /** test ids */
  skipTestsDueToSetupFailure: string[];
  fatalUnknownTestIds?: string[];
  stoppedDueToUnhandledErrorInTestFail?: boolean;
};

export type TestOutputPayload = {
  text?: string;
  buffer?: string;
};

export type TeardownErrorsPayload = {
  fatalErrors: TestInfoErrorPayload[];
};

export type EnvProducedPayload = [string, string | null][];

export function serializeConfig(config: FullConfigInternal, passCompilationCache: boolean): SerializedConfig {
  const result: SerializedConfig = {
    location: { configDir: config.configDir, resolvedConfigFile: config.config.configFile },
    configCLIOverrides: config.configCLIOverrides,
    compilationCache: passCompilationCache ? serializeCompilationCache() : undefined,
  };

  try {
    result.metadata = JSON.stringify(config.config.metadata);
  } catch {}

  return result;
}

export function stdioChunkToParams(chunk: Uint8Array | string): TestOutputPayload {
  if (chunk instanceof Uint8Array) {
    return { buffer: Buffer.from(chunk).toString('base64') };
  }
  if (typeof chunk !== 'string') {
    return { text: util.inspect(chunk) };
  }
  return { text: chunk };
}

export function toTestInfoErrorPayload(error: TestInfoError): TestInfoErrorPayload {
  const result: TestInfoErrorPayload = {};
  if (error.message !== undefined) {
    result.message = error.message;
  }
  if (error.stack !== undefined) {
    result.stack = error.stack;
  }
  if (error.value !== undefined) {
    result.value = error.value;
  }
  if (error.cause !== undefined) {
    result.cause = toTestInfoErrorPayload(error.cause);
  }
  return result;
}
