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
import path from 'path';
import { test, expect } from './fixtures';

test('should respect --snapshot-mode=full', async ({ startClient, server }) => {
  server.setContent('/', `<button>Button 1</button>`, 'text/html');

  const { client } = await startClient({
    args: ['--snapshot-mode=full'],
  });

  expect(
    await client.callTool({
      name: 'browser_navigate',
      arguments: {
        url: server.PREFIX,
      },
    })
  ).toHaveResponse({
    snapshot: expect.stringContaining(`- button "Button 1" [ref=e2]`),
  });

  await client.callTool({
    name: 'browser_evaluate',
    arguments: {
      function: `async () => {
        const button2 = document.createElement('button');
        button2.textContent = 'Button 2';
        document.body.appendChild(button2);
      }`,
    },
  });

  expect(
    await client.callTool({
      name: 'browser_snapshot',
    })
  ).toHaveResponse({
    inlineSnapshot: expect.stringContaining(`- button "Button 1" [ref=e2]
  - button "Button 2" [ref=e3]`),
  });
});

test('should respect --snapshot-mode=none', async ({ startClient, server }) => {
  server.setContent('/', `<button>Button 1</button>`, 'text/html');

  const { client } = await startClient({
    args: ['--snapshot-mode=none'],
  });

  expect(
    await client.callTool({
      name: 'browser_navigate',
      arguments: {
        url: server.PREFIX,
      },
    })
  ).toHaveResponse({
    page: `- Page URL: ${server.PREFIX}/`,
  });
});

test('should not inline console messages with --snapshot-mode=none', async ({ startClient, server }) => {
  server.setContent(
    '/',
    `
    <title>Tab one</title>
    <body>
      <button>Click me</button>
      <script>
        console.log('info message');
        console.error('error message');
      </script>
    </body>
  `,
    'text/html'
  );

  const { client } = await startClient({
    args: ['--snapshot-mode=none'],
  });

  const response = await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(response).not.toHaveResponse({
    events: expect.stringContaining('error message'),
  });
});

test('should respect --snapshot-boxes', async ({ startClient, server }) => {
  server.setContent(
    '/',
    `
    <style>body { margin: 0; }</style>
    <button style="position:absolute;left:100px;top:50px;width:80px;height:40px;margin:0;padding:0;border:0;">click</button>
  `,
    'text/html'
  );

  const { client } = await startClient({
    args: ['--snapshot-boxes'],
  });

  expect(
    await client.callTool({
      name: 'browser_navigate',
      arguments: {
        url: server.PREFIX,
      },
    })
  ).toHaveResponse({
    snapshot: expect.stringContaining(`- button "click" [ref=e1] [box=100,50,80,40]`),
  });

  expect(
    await client.callTool({
      name: 'browser_snapshot',
    })
  ).toHaveResponse({
    inlineSnapshot: expect.stringContaining(`- button "click" [ref=e1] [box=100,50,80,40]`),
  });
});

test('should respect snapshot[filename]', async ({ client, server }, testInfo) => {
  server.setContent('/', `<button>Button 1</button>`, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: {
      url: server.PREFIX,
    },
  });

  expect(
    await client.callTool({
      name: 'browser_snapshot',
      arguments: {
        filename: 'snapshot1.yml',
      },
    })
  ).toHaveTextResponse(expect.stringContaining('snapshot1.yml'));

  expect(await fs.promises.readFile(path.join(testInfo.outputPath(), 'snapshot1.yml'), 'utf8')).toContain(`- button "Button 1" [ref=e2]`);
});

test.describe('--snapshot-mode=diff', () => {
  const todoPage = `
    <main>
      <h1>Todos</h1>
      <button onclick="add()">Add</button>
      <button onclick="document.querySelector('li').remove()">Remove</button>
      <button>Nothing</button>
      <button onclick="document.querySelector('main').innerHTML = Array.from({ length: 60 }, (_, i) => '<p>Line ' + i + '</p>').join('')">Replace</button>
      <button onclick="alert('hi')">Alert</button>
      <ul>${Array.from({ length: 30 }, (_, i) => `<li>Todo ${i}</li>`).join('')}</ul>
      <section aria-label="Totals"><p>30 left</p></section>
    </main>
    <script>
      function add() {
        document.querySelector('ul').insertAdjacentHTML('beforeend', '<li>New <a href="#">link</a></li>');
        document.querySelector('p').textContent = '31 left';
      }
    </script>
  `;
  const changes = (response: any) => response.content[0].text.match(/```diff\n([^]*?)\n```/)?.[1].split('\n');

  test('should list what changed, with the elements around it', async ({ startClient, server }) => {
    server.setContent('/', todoPage, 'text/html');
    const { client } = await startClient({ args: ['--snapshot-mode=diff'] });
    const click = (target: string) => client.callTool({ name: 'browser_click', arguments: { element: 'button', target } });

    const first = await client.callTool({ name: 'browser_navigate', arguments: { url: server.PREFIX } });
    expect(first).toHaveResponse({ snapshot: expect.stringContaining('- button "Add" [ref=e4]') });
    expect(first).not.toHaveTextResponse(expect.stringContaining('previous snapshot'));

    const added = await click('e4');
    /** The whole snapshot is still there to read. */
    expect(added).toHaveResponse({ snapshot: expect.stringContaining('Todo 17') });
    expect(changes(added)).toEqual([
      '  - main [ref=e2]:',
      '-   - button "Add" [ref=e4]',
      '+   - button "Add" [active] [ref=e4]',
      '    - list [ref=e9]:',
      '+     - listitem [ref=e42]:',
      '+       - text: New',
      '+       - link "link" [ref=e43] [cursor=pointer]:',
      '+         - /url: "#"',
      '    - region "Totals" [ref=e40]:',
      '-     - paragraph [ref=e41]: 30 left',
      '+     - paragraph [ref=e41]: 31 left',
    ]);

    /** Moves the focus only, then nothing at all. */
    expect(changes(await click('e6'))).toHaveLength(5);
    expect(await click('e6')).toHaveTextResponse(expect.stringContaining('- Same as the previous snapshot'));

    const removed = await click('e5');
    expect(changes(removed)).toContain('-     - listitem [ref=e10]: Todo 0');

    expect(await click('e7')).toHaveTextResponse(expect.stringContaining('- Most of the page changed since the previous snapshot, read this one'));
  });

  test('should compare with the last whole snapshot of the same tab', async ({ startClient, server }) => {
    server.setContent('/', todoPage, 'text/html');
    server.setContent('/other', '<p>Other</p>', 'text/html');
    const { client } = await startClient({ args: ['--snapshot-mode=diff'] });
    await client.callTool({ name: 'browser_navigate', arguments: { url: server.PREFIX } });
    await client.callTool({ name: 'browser_evaluate', arguments: { function: '() => { document.querySelector("h1").textContent = "Tasks"; }' } });
    /** Part of the page is not something to compare with. */
    await client.callTool({ name: 'browser_snapshot', arguments: { target: 'e9' } });

    const other = await client.callTool({ name: 'browser_tabs', arguments: { action: 'new', url: server.PREFIX + '/other' } });
    expect(other).not.toHaveTextResponse(expect.stringContaining('previous snapshot'));

    await client.callTool({ name: 'browser_tabs', arguments: { action: 'select', index: 0 } });
    const click = await client.callTool({ name: 'browser_click', arguments: { element: 'todo', target: 'e10' } });
    expect(changes(click)).toEqual(['  - main [ref=e2]:', '-   - heading "Todos" [level=1] [ref=e3]', '+   - heading "Tasks" [level=1] [ref=e42]']);
  });

  test('should not compare with a page that a dialog blocks', async ({ startClient, server }) => {
    server.setContent('/', todoPage, 'text/html');
    const { client } = await startClient({ args: ['--snapshot-mode=diff'] });
    await client.callTool({ name: 'browser_navigate', arguments: { url: server.PREFIX } });
    const dialog = await client.callTool({ name: 'browser_click', arguments: { element: 'button', target: 'e8' } });
    expect(dialog).toHaveResponse({ modalState: expect.stringContaining('"alert" dialog') });
    expect(dialog).not.toHaveTextResponse(expect.stringContaining('previous snapshot'));

    await client.callTool({ name: 'browser_handle_dialog', arguments: { accept: true } });
    const next = await client.callTool({ name: 'browser_click', arguments: { element: 'button', target: 'e6' } });
    expect(changes(next)).toEqual(['  - main [ref=e2]:', '-   - button "Nothing" [ref=e6]', '+   - button "Nothing" [active] [ref=e6]']);
  });
});
