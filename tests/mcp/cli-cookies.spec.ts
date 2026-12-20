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

import fs from 'fs';
import { test, expect } from './cli-fixtures';

test('cookie-list shows no cookies when empty', async ({ cli, server, mcpBrowser }, testInfo) => {
  test.skip(mcpBrowser === 'msedge', 'Edge is leaking some internal cookies');
  const config = { capabilities: ['storage'] };
  await fs.promises.writeFile(testInfo.outputPath('.playwright', 'cli.config.json'), JSON.stringify(config, null, 2));

  await cli('open', server.EMPTY_PAGE);
  const { output } = await cli('cookie-list');
  expect(output).toBe('No cookies found');
});

test('cookie-set and cookie-get', async ({ cli, server }, testInfo) => {
  const config = { capabilities: ['storage'] };
  await fs.promises.writeFile(testInfo.outputPath('.playwright', 'cli.config.json'), JSON.stringify(config, null, 2));

  await cli('open', server.EMPTY_PAGE);

  await cli('cookie-set', 'testCookie', 'testValue');

  const { output: getOutput } = await cli('cookie-get', 'testCookie');
  expect(getOutput).toMatch(/^testCookie=testValue \(domain: [^,]+, path: \/, httpOnly: \w+, secure: \w+, sameSite: \w+\)$/);
});

test('cookie-list shows cookies', async ({ cli, server }, testInfo) => {
  const config = { capabilities: ['storage'] };
  await fs.promises.writeFile(testInfo.outputPath('.playwright', 'cli.config.json'), JSON.stringify(config, null, 2));

  await cli('open', server.EMPTY_PAGE);
  await cli('cookie-set', 'cookie1', 'value1');
  await cli('cookie-set', 'cookie2', 'value2');

  const { output } = await cli('cookie-list');
  const lines = output.split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^cookie1=value1 \(domain: [^,]+, path: \/\)$/);
  expect(lines[1]).toMatch(/^cookie2=value2 \(domain: [^,]+, path: \/\)$/);
});

test('cookie-delete removes cookie', async ({ cli, server }, testInfo) => {
  const config = { capabilities: ['storage'] };
  await fs.promises.writeFile(testInfo.outputPath('.playwright', 'cli.config.json'), JSON.stringify(config, null, 2));

  await cli('open', server.EMPTY_PAGE);
  await cli('cookie-set', 'testCookie', 'testValue');

  await cli('cookie-delete', 'testCookie');

  const { output: getOutput } = await cli('cookie-get', 'testCookie');
  expect(getOutput).toBe(`Cookie 'testCookie' not found`);
});

test('cookie-clear removes all cookies', async ({ cli, server }, testInfo) => {
  const config = { capabilities: ['storage'] };
  await fs.promises.writeFile(testInfo.outputPath('.playwright', 'cli.config.json'), JSON.stringify(config, null, 2));

  await cli('open', server.EMPTY_PAGE);
  await cli('cookie-set', 'cookie1', 'value1');
  await cli('cookie-set', 'cookie2', 'value2');

  await cli('cookie-clear');

  const { output: listOutput } = await cli('cookie-list');
  expect(listOutput).toBe('No cookies found');
});
