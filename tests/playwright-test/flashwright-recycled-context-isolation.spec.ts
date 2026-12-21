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
 * Flashwright: a recycled context keeps its server id for the next test. What the previous test
 * left behind, its objects and its requests still in flight, must not reach the next test, as
 * they could not if the context had closed. Each test checks that the context was really reused,
 * so that a fallback to a new context cannot hide a regression.
 */

import { test, expect } from './playwright-test-fixtures';

test('objects of the previous test cannot change the next one', async ({ runInlineTest, server }) => {
  const result = await runInlineTest(
    {
      'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        const previous: any = {};
        test('first', async ({ context, page }) => {
          await page.goto('${server.EMPTY_PAGE}');
          const handle = await page.evaluateHandle(() => document.body);
          Object.assign(previous, { context, page, handle, request: context.request, guid: (context as any)._guid });
        });
        test('second', async ({ context, page }) => {
          expect((context as any)._guid).toBe(previous.guid);
          await expect(previous.context.addCookies([{ name: 'stale', value: '1', url: '${server.PREFIX}' }])).rejects.toThrow('has been closed');
          await expect(previous.page.evaluate(() => document.title)).rejects.toThrow('has been closed');
          await expect(previous.request.get('${server.EMPTY_PAGE}')).rejects.toThrow(/Test ended|has been closed/);
          await expect(page.evaluate(h => h, previous.handle)).rejects.toThrow('no object with guid');
          expect(await context.cookies()).toEqual([]);
        });
      `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(2);
});

test('a response that arrives after the test ended cannot set cookies for the next one', async ({ runInlineTest, server }) => {
  let held: { res: any; closed: boolean } | undefined;
  server.setRoute('/held', (req, res) => {
    const entry = { res, closed: false };
    held = entry;
    req.socket.on('close', () => (entry.closed = true));
  });
  server.setRoute('/arrived', (_req, res) => {
    res.statusCode = held ? 200 : 404;
    res.end();
  });
  server.setRoute('/release', (_req, res) => {
    if (held && !held.closed) {
      held.res.writeHead(200, { 'Set-Cookie': 'late=1; Path=/' });
      held.res.end('late');
    }
    res.end(held?.closed ? 'aborted' : 'sent');
  });
  const result = await runInlineTest(
    {
      'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        let guid: string;
        test('first', async ({ context }) => {
          guid = (context as any)._guid;
          context.request.get('${server.PREFIX}/held').catch(() => {});
          await expect.poll(async () => (await fetch('${server.PREFIX}/arrived')).status).toBe(200);
        });
        test('second', async ({ context }) => {
          expect((context as any)._guid).toBe(guid);
          expect(await context.cookies()).toEqual([]);
          console.log('%%' + await (await fetch('${server.PREFIX}/release')).text());
          await new Promise(f => setTimeout(f, 300));
          expect(await context.cookies()).toEqual([]);
        });
      `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(2);
  expect(result.outputLines).toEqual(['aborted']);
});
