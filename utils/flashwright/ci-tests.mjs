/** Flashwright: discover additions against the pristine Playwright import, even without a naming prefix. */
import { execFileSync } from 'node:child_process';

const upstream = '65b662a9f8a6b79f06a5bd100e3660c70f0d07b6';
const added = execFileSync('git', ['diff', '--no-renames', '--diff-filter=A', '--name-only', upstream, 'HEAD', '--', 'tests'], { encoding: 'utf8' });
const suites = {
  'playwright-test': ['ttest'],
  'library': ['playwright', 'test', '--config=tests/library/playwright.config.ts', '--project=chromium-library', '--test-order=file'],
  'mcp': ['test-mcp', '--project=chromium'],
};
const files = added.split('\n').filter(file => /\.(spec|test)\.[cm]?[jt]sx?$/.test(file));
const groups = Map.groupBy(files, file => file.split('/')[1]);
for (const [suite, paths] of groups) {
  if (suite === 'page')
    continue;
  if (!Object.hasOwn(suites, suite))
    throw new Error(`Assign a CI job for ${paths.join(', ')}`);
}
for (const [suite, command] of Object.entries(suites)) {
  const paths = groups.get(suite)?.filter(file => file !== 'tests/playwright-test/assets/narrated-video-sample/sample.spec.ts');
  if (!paths?.length)
    throw new Error(`No fork tests found for ${suite}`);
  console.log(`${suite}: ${paths.length} fork specs`);
  execFileSync('bun', ['run', ...command, '--workers=2', ...paths, ...process.argv.slice(2)], { stdio: 'inherit' });
}
