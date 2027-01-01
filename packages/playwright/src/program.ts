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

/* eslint-disable no-console */

import 'playwright-core/lib/bootstrap';

import { libCli, tools } from 'playwright-core/lib/coreBundle';
import { program } from 'commander';
import { setBoxedStackPrefixes } from '@utils/stackTrace';
import { gracefullyProcessExitDoNotHang } from '@utils/processLauncher';
import { getPackageManagerExecCommand } from '@utils/env';
import { builtInReporters, config, configLoader } from './common';
import { runTests, clearCache, runTestServerAction } from './cli/testActions';
import { packageRoot, packageJSON } from './package';

export { program };

import type { TraceMode } from '../types/test';
import type { Command } from 'commander';

setBoxedStackPrefixes([packageRoot]);
/**
 * Flashwright: `test` is by far the most common command; skip loading the other commands'
 * implementations (trace tools, MCP servers, reports, agents) unless they are requested.
 */
if (process.argv[2] !== 'test') {
  libCli.decorateProgram(program);
} else {
  program.name(`${getPackageManagerExecCommand()} playwright`);
}

const reportActions = () => require('./cli/reportActions') as typeof import('./cli/reportActions');
const testBackend = () => require('./mcp/test/testBackend') as typeof import('./mcp/test/testBackend');
const agentGenerators = () => require('./agents/generateAgents') as typeof import('./agents/generateAgents');
const codemod = () => (require('./runner') as typeof import('./runner')).codemod;
const doctor = () => (require('./runner') as typeof import('./runner')).doctor;
const acceptSnapshots = () => (require('./runner') as typeof import('./runner')).acceptSnapshots;
const narratedVoice = () => (require('./runner') as typeof import('./runner')).narratedVoice;

function addTestCommand(program: Command) {
  const command = program.command('test [test-filter...]');
  command.description('run tests with Playwright Test');
  const options = testOptions.sort((a, b) => a[0].replace(/-/g, '').localeCompare(b[0].replace(/-/g, '')));
  options.forEach(([name, { description, choices, preset }]) => {
    const option = command.createOption(name, description);
    if (choices) {
      option.choices(choices);
    }
    if (preset) {
      option.preset(preset);
    }
    /**
     * We don't set the default value here, because we want not specified options to
     * fall back to the user config, which we haven't parsed yet.
     */
    command.addOption(option);
    return command;
  });
  command.action(async (args, opts) => {
    /**
     * Args supplied after `--` are appended to the variadic [test-filter...]
     * by commander. Strip them so they aren't used as filter regexes; users
     * who need to read them go through FullConfig.argv (full process.argv).
     */
    const dashDashIndex = process.argv.indexOf('--');
    const postDashCount = dashDashIndex >= 0 ? process.argv.length - 1 - dashDashIndex : 0;
    const testFilters = args.slice(0, args.length - postDashCount);
    try {
      await runTests(testFilters, opts);
    } catch (e) {
      console.error(e);
      gracefullyProcessExitDoNotHang(1);
    }
  });
  command.addHelpText(
    'afterAll',
    `
Arguments [test-filter...]:
  Pass arguments to filter test files. Each argument is treated as a regular expression. Matching is performed against the absolute file paths.

Examples:
  $ npx playwright test my.spec.ts
  $ npx playwright test some.spec.ts:42
  $ npx playwright test --headed
  $ npx playwright test --project=webkit`
  );
}

/** Flashwright: rewrites the discouraged selector-based calls to locators. */
function addCodemodCommand(program: Command) {
  const command = program.command('codemod [paths...]');
  command.description('rewrite deprecated selector-based calls, such as page.click(selector), to locators');
  command.option('--write', 'apply the changes instead of printing them as a diff');
  command.option('--keep-first', 'add .first() to each rewritten locator, so that a selector matching several elements still acts on the first one');
  command.addHelpText(
    'afterAll',
    `
Examples:

  $ npx playwright codemod
  $ npx playwright codemod tests --write`
  );
  command.action(async (paths: string[], options: { write?: boolean; keepFirst?: boolean }) => {
    const code = await codemod().runCodemod(paths, { write: !!options.write, keepFirst: !!options.keepFirst });
    gracefullyProcessExitDoNotHang(code);
  });
}

/** Flashwright: makes the last run's actual screenshots and snapshots the expected ones. */
function addAcceptSnapshotsCommand(program: Command) {
  const command = program.command('accept-snapshots');
  command.description(
    `make what the last run's failed screenshot and snapshot comparisons produced the expected snapshots, without running the tests`
  );
  command.option('-c, --config <file>', `Configuration file, or a test directory with optional "playwright.config.{m,c}?{js,ts}"`);
  command.option('--manifest <file>', 'Path to the snapshot manifest produced by the failed run');
  command.option('--run-id <id>', 'Reject a manifest replaced by a subsequent run');
  command.action(async (options: { config?: string; manifest?: string; runId?: string }) => {
    const code = await acceptSnapshots().runAcceptSnapshots(options);
    gracefullyProcessExitDoNotHang(code);
  });
}

/** Flashwright: downloads the free voice for --video and --demo, which is too large for the install. */
function addInstallVoiceCommand(program: Command) {
  const command = program.command('install-voice');
  command.description('download Kokoro, a free natural voice that runs on this machine, for videos made with --video and --demo (about 500 MB)');
  command.action(async () => {
    const code = await narratedVoice().runInstallVoice();
    gracefullyProcessExitDoNotHang(code);
  });
}

/** Flashwright: a read-only check of what a run needs. */
function addDoctorCommand(program: Command) {
  const command = program.command('doctor');
  command.description('check the install, config, test files, browsers and their system libraries, without changing anything');
  command.option('-c, --config <file>', `Configuration file, or a test directory with optional "playwright.config.{m,c}?{js,ts}"`);
  command.option('--json', 'print the checks as JSON');
  command.action(async (options: { config?: string; json?: boolean }) => {
    const code = await doctor().runDoctor(options);
    gracefullyProcessExitDoNotHang(code);
  });
}

function addClearCacheCommand(program: Command) {
  const command = program.command('clear-cache');
  command.description('clears build and test caches');
  command.option('-c, --config <file>', `Configuration file, or a test directory with optional "playwright.config.{m,c}?{js,ts}"`);
  command.action(async opts => {
    await clearCache(opts);
  });
}

function addTestServerCommand(program: Command) {
  const command = program.command('test-server', { hidden: true });
  command.description('start test server');
  command.option('-c, --config <file>', `Configuration file, or a test directory with optional "playwright.config.{m,c}?{js,ts}"`);
  command.option('--host <host>', 'Host to start the server on', 'localhost');
  command.option('--port <port>', 'Port to start the server on', '0');
  command.action(async opts => {
    await runTestServerAction(opts);
  });
}

function addShowReportCommand(program: Command) {
  const command = program.command('show-report [report]');
  command.description('show HTML report');
  command.action(async (report, options) => {
    await reportActions().showReport(report, options.host, +options.port);
  });
  command.option('--host <host>', 'Host to serve report on', 'localhost');
  command.option('--port <port>', 'Port to serve report on', '9323');
  command.addHelpText(
    'afterAll',
    `
Arguments [report]:
  When specified, opens given report, otherwise opens last generated report.
  Accepts a directory or a .zip archive whose top-level entry is "index.html" (e.g. one downloaded from a CI artifact).

Examples:
  $ npx playwright show-report
  $ npx playwright show-report playwright-report
  $ npx playwright show-report playwright-report.zip`
  );
}

function addMergeReportsCommand(program: Command) {
  const command = program.command('merge-reports [dir]');
  command.description('merge multiple blob reports (for sharded tests) into a single report');
  command.action(async (dir, options) => {
    try {
      await reportActions().mergeReports(dir, options);
    } catch (e) {
      console.error(e);
      gracefullyProcessExitDoNotHang(1);
    }
  });
  command.option('-c, --config <file>', `Configuration file. Can be used to specify additional configuration for the output report.`);
  command.option(
    '--reporter <reporter>',
    `Reporter to use, comma-separated, can be ${builtInReporters.map(name => `"${name}"`).join(', ')} (default: "${config.defaultReporter}")`
  );
  command.addHelpText(
    'afterAll',
    `
Arguments [dir]:
  Directory containing blob reports.

Examples:
  $ npx playwright merge-reports playwright-report`
  );
}

function addTestMCPServerCommand(program: Command) {
  const command = program.command('run-test-mcp-server', { hidden: true });
  command.description('Interact with the test runner over MCP');
  command.option('--headless', 'run browser in headless mode, headed by default');
  command.option('-c, --config <file>', `Configuration file, or a test directory with optional "playwright.config.{m,c}?{js,ts}"`);
  command.option('--host <host>', 'host to bind server to. Default is localhost. Use 0.0.0.0 to bind to all interfaces.');
  command.option('--port <port>', 'port to listen on for SSE transport.');
  command.action(async options => {
    tools.setupExitWatchdog();
    const { TestServerBackend, testServerBackendTools } = testBackend();
    const factory: tools.ServerBackendFactory = {
      name: 'Playwright Test Runner',
      nameInConfig: 'playwright-test-runner',
      version: packageJSON.version,
      toolSchemas: testServerBackendTools.map(tool => tool.schema),
      create: async () => new TestServerBackend(options.config, { muteConsole: options.port === undefined, headless: options.headless }),
    };
    /** TODO: add all options from mcp.startHttpServer. */
    await tools.start(factory, { port: options.port === undefined ? undefined : +options.port, host: options.host });
  });
}

function addInitAgentsCommand(program: Command) {
  const command = program.command('init-agents');
  command.description('Initialize repository agents');
  const option = command.createOption('--loop <loop>', 'Agentic loop provider');
  option.choices(['claude', 'codex', 'copilot', 'opencode', 'vscode', 'vscode-legacy']);
  command.addOption(option);
  command.option('-c, --config <file>', `Configuration file to find a project to use for seed test`);
  command.option('--project <project>', 'Project to use for seed test');
  command.option('--prompts', 'Whether to include prompts in the agent initialization');
  command.action(async opts => {
    const loadedConfig = await configLoader.loadConfigFromFile(opts.config);
    if (opts.loop === 'opencode') {
      await agentGenerators().OpencodeGenerator.init(loadedConfig, opts.project, opts.prompts);
    } else if (opts.loop === 'vscode-legacy') {
      await agentGenerators().VSCodeGenerator.init(loadedConfig, opts.project);
    } else if (opts.loop === 'claude') {
      await agentGenerators().ClaudeGenerator.init(loadedConfig, opts.project, opts.prompts);
    } else if (opts.loop === 'codex') {
      await agentGenerators().CodexGenerator.init(loadedConfig, opts.project, opts.prompts);
    } else {
      await agentGenerators().CopilotGenerator.init(loadedConfig, opts.project, opts.prompts);
      return;
    }
  });
}

function addInitSkillsCommand(program: Command) {
  const command = program.command('init-skills');
  command.description('Install Playwright agent skills');
  const option = command.createOption('--loop <loop>', 'Agentic loop provider');
  option.choices(['claude', 'agents']);
  option.default('claude');
  command.addOption(option);
  command.action(async opts => {
    try {
      await tools.installSkills(tools.allSkills, opts.loop);
    } catch (e) {
      console.error(e);
      gracefullyProcessExitDoNotHang(1);
    }
  });
}

const kTraceModes: TraceMode[] = [
  'on',
  'off',
  'on-first-retry',
  'on-all-retries',
  'retain-on-failure',
  'retain-on-first-failure',
  'retain-on-failure-and-retries',
];

/** Note: update docs/src/test-cli-js.md when you update this, program is the source of truth. */

const testOptions: [string, { description: string; choices?: string[]; preset?: string }][] = [
  [
    '--add-reporter <reporter>',
    {
      description: `Reporter to add on top of the configured reporters, comma-separated, can be ${builtInReporters.map(name => `"${name}"`).join(', ')} or a path to a reporter module`,
    },
  ],
  /** deprecated */
  ['--browser <browser>', { description: `Browser to use for tests, one of "all", "chromium", "firefox" or "webkit" (default: "chromium")` }],
  ['-c, --config <file>', { description: `Configuration file, or a test directory with optional "playwright.config.{m,c}?{js,ts}"` }],
  [
    '--debug [mode]',
    {
      description: `Run tests with Playwright Inspector. Shortcut for "PWDEBUG=1" environment variable and "--timeout=0 --max-failures=1 --headed --workers=1" options`,
      choices: ['inspector', 'cli'],
      preset: 'inspector',
    },
  ],
  ['--fail-on-flaky-tests', { description: `Fail if any test is flagged as flaky (default: false)` }],
  ['--forbid-only', { description: `Fail if test.only is called (default: false)` }],
  ['--fully-parallel', { description: `Run all tests in parallel (default: false)` }],
  ['--global-timeout <timeout>', { description: `Maximum time this test suite can run in milliseconds (default: unlimited)` }],
  ['-g, --grep <grep>', { description: `Only run tests matching this regular expression (default: ".*")` }],
  ['-G, --grep-invert <grep>', { description: `Only run tests that do not match this regular expression` }],
  ['--headed', { description: `Run tests in headed browsers (default: headless)` }],
  ['--ignore-snapshots', { description: `Ignore screenshot and snapshot expectations` }],
  ['--last-failed', { description: `Only re-run the failures` }],
  [
    '--last-failed-file <file>',
    {
      description: `Override the default path for the last-run JSON file used with --last-failed (default: <outputDir>/.last-run.json). Same as PLAYWRIGHT_LAST_RUN_OUTPUT_FILE environment variable.`,
    },
  ],
  ['--list', { description: `Collect all the tests and report them, but do not run` }],
  ['--max-failures <N>', { description: `Stop after the first N failures` }],
  ['--demo', { description: `Make a video to show to others: like --video, without test names and results, and without tests that failed` }],
  ['--no-deps', { description: `Do not run project dependencies` }],
  ['--no-video-captions', { description: `With --video or --demo, draw no captions under the page` }],
  ['--no-video-voice', { description: `With --video or --demo, make a video without a voice` }],
  ['--no-video-zoom', { description: `With --video or --demo, keep the whole page in view` }],
  ['--output <dir>', { description: `Folder for output artifacts (default: "test-results")` }],
  [
    '--only-changed [ref]',
    {
      description: `Only run test files that have been changed between 'HEAD' and 'ref'. Defaults to running all uncommitted changes. Only supports Git.`,
    },
  ],
  ['--pass-with-no-tests', { description: `Makes test run succeed even if no tests were found` }],
  [
    '--project <project-name...>',
    { description: `Only run tests from the specified list of projects, supports '*' wildcard (default: run all projects)` },
  ],
  ['--prune-snapshots', { description: `After a complete run that passes, delete the snapshot files that no test used` }],
  ['--quiet', { description: `Suppress stdio` }],
  [
    '--record-coverage',
    { description: `Record V8 function coverage for passing Chromium tests so --only-changed selects tests affected by app changes` },
  ],
  ['--repeat-each <N>', { description: `Run each test N times (default: 1)` }],
  [
    '--reporter <reporter>',
    {
      description: `Reporter to use, comma-separated, can be ${builtInReporters.map(name => `"${name}"`).join(', ')} (default: "${config.defaultReporter}")`,
    },
  ],
  ['--retries <retries>', { description: `Maximum retry count for flaky tests, zero for no retries (default: no retries)` }],
  ['--run-agents <mode>', { description: `Run agents to generate the code for page.perform`, choices: ['missing', 'all', 'none'], preset: 'none' }],
  [
    '--shard <shard>',
    { description: `Shard tests and execute only the selected shard, specify in the form "current/all", 1-based, for example "3/5"` },
  ],
  [
    '--test-list <file>',
    { description: `Path to a file containing a list of tests to run. See https://playwright.dev/docs/test-cli for more details.` },
  ],
  [
    '--test-list-invert <file>',
    { description: `Path to a file containing a list of tests to skip. See https://playwright.dev/docs/test-cli for more details.` },
  ],
  [
    '--shuffle [seed]',
    { description: `Schedule test files, and tests in parallel mode, in a random order; pass a seed to reproduce a previous order` },
  ],
  [
    '--test-order <order>',
    {
      description: `Order in which tests start: "longest-first" (by the previous run's durations, the default) or "file"`,
      choices: ['longest-first', 'file'],
    },
  ],
  ['--timeout <timeout>', { description: `Specify test timeout threshold in milliseconds, zero for unlimited (default: ${config.defaultTimeout})` }],
  ['--trace <mode>', { description: `Force tracing mode`, choices: kTraceModes as string[] }],
  [
    '--tsconfig <path>',
    { description: `Path to a single tsconfig applicable to all imported files (default: look up tsconfig for each imported file separately)` },
  ],
  ['--ui', { description: `Run tests in interactive UI mode` }],
  ['--ui-host <host>', { description: `Host to serve UI on; specifying this option opens UI in a browser tab` }],
  ['--ui-port <port>', { description: `Port to serve UI on, 0 for any free port; specifying this option opens UI in a browser tab` }],
  [
    '-u, --update-snapshots [mode]',
    {
      description: `Update snapshots with actual results. Running tests without the flag defaults to "default"`,
      choices: ['all', 'changed', 'missing', 'none', 'default'],
      preset: 'changed',
    },
  ],
  [
    '--update-source-method <method>',
    { description: `Chooses the way source is updated (default: "patch")`, choices: ['overwrite', '3way', 'patch'] },
  ],
  [
    '-j, --workers <workers>',
    { description: `Number of concurrent workers or percentage of logical CPU cores, use 1 to run in a single worker (default: 50%)` },
  ],
  [
    '--video',
    {
      description: `Make one video of the run, with a voice, captions, a cursor and a camera, in the output directory. Say things in it with the "narrate" fixture`,
    },
  ],
  ['--watch', { description: `Run the tests of changed files again, in the terminal; press h for the other commands` }],
  ['--workers-per-process <count>', { description: `Number of workers that share one worker process (default: 1)` }],
  ['-x', { description: `Stop after the first failure` }],
];

addTestCommand(program);
addShowReportCommand(program);
addMergeReportsCommand(program);
addClearCacheCommand(program);
addDoctorCommand(program);
addAcceptSnapshotsCommand(program);
addInstallVoiceCommand(program);
addCodemodCommand(program);
addTestMCPServerCommand(program);
addTestServerCommand(program);
addInitAgentsCommand(program);
addInitSkillsCommand(program);
