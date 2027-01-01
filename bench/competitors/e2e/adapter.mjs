/**
 * e2e port of the scenarios, with the calls its Playwright migration guide maps each step to:
 * https://github.com/e2e-inc/e2e. Needs 0.27 or newer: `screen.locator`, which takes the CSS
 * selectors every port uses, isn't in 0.26.
 */
import { parseTarget, selectors } from '../scenarios.mjs';

const exact = text => `/^${text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$/`;
const locator = (css, within) => `screen.locator(${JSON.stringify(css)}${within ? `, { within: ${within} }` : ''})`;
const todo = text => `${locator(selectors.todoTitle)}.filter({ hasText: ${exact(text)} })`;
const item = text => text === undefined ? locator(selectors.item) : `${locator(selectors.item)}.filter({ has: ${locator('label')}.filter({ hasText: ${exact(text)} }) })`;

function emitTest(scenario) {
  let hovered;
  const target = name => {
    const { kind, text } = parseTarget(name);
    switch (kind) {
      case 'todo': return todo(text);
      case 'toggle': return text === undefined ? locator(selectors.toggle) : locator('.toggle', item(text));
      case 'filter': return locator(selectors[name]);
      case 'delete': return locator('.destroy', hovered);
      default: return locator(selectors[kind]);
    }
  };
  const lines = scenario.steps.flatMap(([action, name, value]) => {
    switch (action) {
      case 'add': return [`await ${target('new')}.fill(${JSON.stringify(name)});`, `await ${target('new')}.press('Enter');`];
      case 'fill': return `await ${target(name)}.fill(${JSON.stringify(value)});`;
      case 'press': return `await ${target(name)}.press(${JSON.stringify(value)});`;
      case 'click': return `await ${target(name)}.click();`;
      case 'dblclick': return `await ${target(name)}.dblclick();`;
      case 'hover': hovered = item(parseTarget(name).text); return `await ${hovered}.hover();`;
      case 'visible': return parseTarget(name).kind === 'counter'
        ? `await expect(${target(name)}).toHaveText(${JSON.stringify(parseTarget(name).text)});`
        : `await expect(${target(name)}).toBeVisible();`;
      case 'hidden': return `await expect(${target(name)}).not.toBeVisible();`;
      case 'value': return `await expect(${target(name)}).toHaveValue(${JSON.stringify(value)});`;
      case 'checked': return `await expect(${target(name)}).toBeChecked();`;
      case 'unchecked': return `await expect(${target(name)}).not.toBeChecked();`;
      case 'focused': return `await expect(${target(name)}).toBeFocused();`;
      case 'count': return `await expect(${locator(selectors.item)}).toHaveCount(${name});`;
      case 'items': return `await expect(${locator(selectors.todoTitle)}).toHaveText(${JSON.stringify(name)});`;
      case 'url': return `await expect(screen).toHaveURL(/${name.replace(/[/#]/g, '\\$&')}$/);`;
      default: throw new Error(`Unknown step ${action}`);
    }
  });
  return `test(${JSON.stringify(scenario.title)}, async ({ screen }) => {\n${lines.map(line => `  ${line}\n`).join('')}});`;
}

/** One file per `file`: its tests in order, each under its describe block. */
function emitFile(scenarios) {
  const blocks = [];
  for (const scenario of scenarios) {
    const last = blocks.at(-1);
    if (last && scenario.describe && last.describe === scenario.describe)
      last.tests.push(emitTest(scenario));
    else
      blocks.push({ describe: scenario.describe, tests: [emitTest(scenario)] });
  }
  const indent = text => text.replace(/^(?=.)/gm, '  ');
  return `import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});
${blocks.map(block => block.describe
    ? `\ntest.describe(${JSON.stringify(block.describe)}, () => {\n${block.tests.map(indent).join('\n\n')}\n});\n`
    : `\n${block.tests.join('\n\n')}\n`).join('')}`;
}

export default {
  label: 'e2e',
  package: 'e2e',
  kind: 'test framework',
  files: scenarios => [
    ...Map.groupBy(scenarios, scenario => scenario.file).entries().map(([file, group]) => ({ path: `tests/${file}.e2e.ts`, contents: emitFile(group) })),
    { path: 'e2e.config.ts', contents: `import { web } from '@e2e-dev/web';
import { defineConfig } from 'e2e';

export default defineConfig({
  targets: [{
    name: 'web',
    engine: web({ app: { url: process.env.APP_URL! }, viewport: { width: 1280, height: 720 } }),
  }],
  workers: Number(process.env.WORKERS),
  retries: 0,
  reporters: ['dot'],
  trace: 'off',
  video: 'off',
  telemetry: false,
});
` },
  ],
  command: ({ node }) => ({ command: node, args: ['node_modules/e2e/dist/cli/bin.js', 'run'], env: {} }),
  /** The summary also counts files, as "Test Files  7 passed". */
  passed: output => Number(/^\s*Tests\s+(\d+) passed/m.exec(output)?.[1] ?? 0),
};
