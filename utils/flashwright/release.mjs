#!/usr/bin/env node
/**
 * Publishes the next Flashwright version of the three npm packages from a clean checkout of main:
 *
 *   1. checks that main is clean and pushed, and that npm is logged in,
 *   2. picks the next version: <upstream version>-flashwright.<n + 1>, from what npm already has,
 *   3. builds from scratch, packs (pack.mjs) and runs bench/consumer-test.mjs on the tarballs,
 *   4. asks for confirmation, then publishes flashwright-core, flashwright and flashwright-test in that
 *      order as `latest`: it stages each one on npm (`npm stage publish`, which npm requires of tokens
 *      that skip two-factor authentication) and approves it (`npm stage approve`), which prints a
 *      link to approve it in the browser,
 *   5. tags the commit v<version>, pushes the tag and creates its GitHub Release.
 *
 * Usage: bun run release [--dry-run] [--ci] [--version <version>] [--skip-build] [--skip-check] [--yes] [--otp <code>]
 * --dry-run does everything up to the publish, which it runs with `npm publish --dry-run`.
 * --ci is for .github/workflows/release.yml: npm authenticates with the workflow's OIDC token (trusted
 * publishing), and each package is published directly, with no staging and no approval link.
 * Re-running after a failed publish continues: packages already on npm at that version are skipped,
 * and packages already staged at that version are approved without staging them again.
 * npm logs in with NPM_TOKEN, from the environment or from .env at the repository root, when it is set.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

const root = path.resolve(import.meta.dirname, '..', '..');
const argValue = name => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};
const flag = name => process.argv.includes(name);
const dryRun = flag('--dry-run');
const ci = flag('--ci');
const otp = argValue('--otp');
const packages = ['flashwright-core', 'flashwright', 'flashwright-test'];

const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options });
const read = (command, args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const fail = message => {
  console.error(`\n${message}`);
  process.exit(1);
};
const step = message => console.log(`\n== ${message}`);

step('Checking the repository and npm');
if (read('git', ['branch', '--show-current']) !== 'main')
  fail('Release from main.');
if (read('git', ['status', '--porcelain', '--untracked-files=no']))
  fail('Commit or stash your changes first: the packages are built from the working tree.');
run('git', ['fetch', '--quiet', 'origin', 'main']);
if (read('git', ['rev-parse', 'HEAD']) !== read('git', ['rev-parse', 'origin/main']))
  fail('main and origin/main differ: push or pull first, so that the published code is on GitHub.');
/** A watch build rewrites lib/ during the release's build, which mixes its unminified bundles into the packages. */
const watchBuilds = () => {
  if (!fs.existsSync('/proc'))
    return [];
  return fs.readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).filter(pid => {
    try {
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      /** build.js starts a vite --watch per web package, and they outlive it when it is killed. */
      const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
      return args.includes('--watch') && args.some(arg => /(utils\/build\/build\.js|vite\/bin\/vite\.js)$/.test(arg)) && (cwd === root || cwd.startsWith(path.join(root, 'packages') + path.sep));
    } catch {
      return false;
    }
  });
};
if (!flag('--skip-build') && watchBuilds().length)
  fail(`A watch build is running in this checkout and would mix its outputs into the packages. Stop it first: kill ${watchBuilds().join(' ')}`);
/**
 * npm reads the token from the environment: the config file only names the variable, so the token is
 * not written anywhere. The rest of the user's npm config stays.
 */
const envFile = path.join(root, '.env');
if (!process.env.NPM_TOKEN && fs.existsSync(envFile)) {
  const token = /^\s*NPM_TOKEN\s*=\s*['"]?([^'"\s]+)/m.exec(fs.readFileSync(envFile, 'utf8'))?.[1];
  if (token)
    process.env.NPM_TOKEN = token;
}
if (process.env.NPM_TOKEN) {
  const userConfig = process.env.NPM_CONFIG_USERCONFIG ?? path.join(os.homedir(), '.npmrc');
  const kept = fs.existsSync(userConfig) ? fs.readFileSync(userConfig, 'utf8').split('\n').filter(line => line.trim() && !line.startsWith('//registry.npmjs.org/:_authToken')) : [];
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flashwright-release-'));
  fs.writeFileSync(path.join(configDir, 'npmrc'), [...kept, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}'].join('\n') + '\n');
  process.env.NPM_CONFIG_USERCONFIG = path.join(configDir, 'npmrc');
  process.on('exit', () => fs.rmSync(configDir, { recursive: true, force: true }));
}
let user;
try {
  user = read('npm', ['whoami']);
} catch {
  /** With trusted publishing npm has no login: it exchanges the workflow's OIDC token when it publishes. */
  if (!dryRun && !ci)
    fail('Not logged in to npm: put NPM_TOKEN in .env, or run `npm login`.');
}
if (ci) {
  if (!dryRun && !process.env.ACTIONS_ID_TOKEN_REQUEST_URL)
    fail('--ci publishes with trusted publishing: run it in GitHub Actions with the id-token: write permission.');
  const [major, minor, patch] = read('npm', ['--version']).split('.').map(Number);
  if (major < 11 || (major === 11 && (minor < 5 || (minor === 5 && patch < 1))))
    fail(`Trusted publishing needs npm 11.5.1 or later, not ${read('npm', ['--version'])}.`);
} else if (!dryRun) {
  try {
    read('npm', ['stage', '--help']);
  } catch {
    fail(`npm ${read('npm', ['--version'])} cannot stage packages: use the npm of the Node in .tools/, or update npm.`);
  }
  /** npm prints the approval link, and waits for it, only in a terminal. */
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    fail('Run the release in a terminal: npm approves each package with a link it only shows there.');
}

const upstreamVersion = JSON.parse(fs.readFileSync(path.join(root, 'packages/playwright-core/package.json'), 'utf8')).version;
const published = name => {
  try {
    const versions = JSON.parse(read('npm', ['view', name, 'versions', '--json']));
    return Array.isArray(versions) ? versions : [versions];
  } catch {
    return [];
  }
};
const publishedVersions = Object.fromEntries(packages.map(name => [name, published(name)]));
let version = argValue('--version');
if (!version) {
  const pattern = new RegExp(`^${upstreamVersion.replace(/\./g, '\\.')}-flashwright\\.(\\d+)$`);
  const numbers = Object.values(publishedVersions).flat().map(v => pattern.exec(v)?.[1]).filter(Boolean).map(Number);
  version = `${upstreamVersion}-flashwright.${Math.max(0, ...numbers) + 1}`;
}
const toPublish = packages.filter(name => !publishedVersions[name].includes(version));
if (!toPublish.length)
  fail(`${version} is already published for all three packages.`);
const tag = `v${version}`;
console.log(`Version ${version}${user ? `, npm user ${user}` : ''}`);

if (!flag('--skip-build')) {
  step('Building from scratch');
  run('bun', ['run', 'clean']);
  run('bun', ['run', 'build']);
}

step('Packing');
run(process.execPath, [path.join(root, 'utils/flashwright/pack.mjs'), '--version', version]);
const { tarballs } = JSON.parse(fs.readFileSync(path.join(root, 'workbench/npm/tarballs.json'), 'utf8'));

if (!flag('--skip-check')) {
  step('Installing the tarballs into a fresh project and running the TodoMVC suite');
  run(process.execPath, [path.join(root, 'bench/consumer-test.mjs'), '--npm']);
}

if (!dryRun && !ci && !flag('--yes')) {
  if (!process.stdin.isTTY)
    fail('Pass --yes to publish without a terminal.');
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`\nPublish ${toPublish.map(name => `${name}@${version}`).join(', ')} to npm as latest, then tag and push ${tag}? [y/N] `);
  prompt.close();
  if (!/^y(es)?$/i.test(answer.trim()))
    fail('Nothing was published.');
}

if (dryRun) {
  step('Publishing (dry run)');
  for (const name of toPublish)
    run('npm', ['publish', tarballs[name], '--tag', 'latest', '--access', 'public', '--dry-run']);
  console.log(`\nDry run done: ${version} would be published. Run without --dry-run to publish.`);
  process.exit(0);
}

const staged = name => JSON.parse(read('npm', ['stage', 'list', name, '--json'])).find(item => item.version === version);
const ask = async question => {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(question);
  prompt.close();
  return answer;
};
/** Without trusted publishing, npm only lets the token stage a package, and a maintainer approves it with a link. */
const stageAndApprove = async name => {
  if (!staged(name))
    run('npm', ['stage', 'publish', tarballs[name], '--tag', 'latest', '--access', 'public']);
  let item = staged(name);
  if (!item)
    fail(`${name}@${version} was staged, but npm does not list it.`);
  while (item.status === 'validating') {
    await new Promise(resolve => setTimeout(resolve, 5000));
    item = staged(name);
  }
  if (item.status !== 'staged')
    fail(`npm did not accept ${name}@${version}: its staged version is ${item.status}. See npm stage view ${item.id}`);
  /** The link lasts a few minutes: when it expires, approving starts again with a new one. */
  for (let attempt = 1; ; attempt++) {
    try {
      run('npm', ['stage', 'approve', item.id, ...(otp ? ['--otp', otp] : [])]);
      break;
    } catch {
      if (flag('--yes') ? attempt >= 5 : !/^(y(es)?)?$/i.test((await ask(`\n${name} was not approved. Try again with a new link? [Y/n] `)).trim()))
        fail(`${name}@${version} is still staged: run the release again to approve it, or reject it with npm stage reject ${item.id}`);
    }
  }
};
/** Each package depends on the one before it at this exact version, so each is published before the next. */
for (const name of toPublish) {
  step(`Publishing ${name}@${version}`);
  /** In CI the trusted publisher of each package allows `npm publish`: no approval. */
  if (ci)
    run('npm', ['publish', tarballs[name], '--tag', 'latest', '--access', 'public']);
  else
    await stageAndApprove(name);
}

step(`Tagging ${tag}`);
if (!read('git', ['tag', '--list', tag]))
  run('git', ['tag', '-a', tag, '-m', `Flashwright ${version}`]);
run('git', ['push', 'origin', tag]);

step(`Creating the GitHub Release of ${tag}`);
const githubRelease = path.join(root, 'utils/flashwright/github-release.mjs');
try {
  run(process.execPath, [githubRelease, tag]);
} catch {
  /** The packages are out and the tag is pushed: this must not read as a failed release. */
  console.error(`\nThe GitHub Release was not created. Log in with gh auth login, then run: node utils/flashwright/github-release.mjs ${tag}`);
}

console.log(`\nPublished ${version}. Check the registry install with: node bench/consumer-test.mjs --registry`);
