#!/usr/bin/env node
/**
 * Copyright 2019 Google Inc. All rights reserved.
 * Modifications copyright (c) Microsoft Corporation.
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

// @ts-check

const fs = require('fs');
const ts = require('typescript');
const nativePath = require('path');
const path = nativePath.posix;
const Module = require('module');

/** path.posix.resolve() treats Windows drive-letter paths as relative, so resolve natively and keep forward slashes. */
const resolvePath = (...segments) => nativePath.resolve(...segments).replace(/\\/g, '/');
const packagesDir = resolvePath(__dirname, '..', 'packages');

const packages = new Map();
packages.set('web', packagesDir + '/web/src/');
packages.set('injected', packagesDir + '/injected/src/');
packages.set('isomorphic', packagesDir + '/isomorphic/');
packages.set('protocol', packagesDir + '/protocol/src/');
packages.set('utils', packagesDir + '/utils/');
packages.set('testIsomorphic', packagesDir + '/playwright/src/isomorphic/');

const peerDependencies = ['electron', 'react', 'react-dom', 'react-dom/client', '@zip.js/zip.js', 'zod', 'zod/v3'];

const depsCache = {};

async function checkDeps() {
  await checkVendorRecipes();
  for (const name of ['playwright', 'playwright-test', 'playwright-core'])
    checkEntrypoints(path.join(packagesDir, name));
  for (const shared of ['utils', 'isomorphic'])
    await innerCheckDeps(path.join(packagesDir, shared), '.');
  await innerCheckDeps(path.join(packagesDir, 'html-reporter'));
  await innerCheckDeps(path.join(packagesDir, 'protocol'));
  await innerCheckDeps(path.join(packagesDir, 'recorder'));
  await innerCheckDeps(path.join(packagesDir, 'trace-viewer'));
  await innerCheckDeps(path.join(packagesDir, 'web'));
  await innerCheckDeps(path.join(packagesDir, 'injected'));

  const corePackageJson = await innerCheckDeps(path.join(packagesDir, 'playwright-core'));
  const playwrightPackageJson = await innerCheckDeps(path.join(packagesDir, 'playwright'));

  let hasVersionMismatch = false;
  for (const [key, value] of Object.entries(corePackageJson.dependencies || {})) {
    const value2 = playwrightPackageJson.dependencies[key];
    if (value2 && value2 !== value) {
      hasVersionMismatch = true;
      console.log(`Dependency version mismatch ${key}: ${value} != ${value2}`);
    }
  }
  if (hasVersionMismatch)
    process.exitCode = 1;
}

/** Flashwright: the type checker, bundler and installed packages have different resolvers. */
async function checkVendorRecipes() {
  const assert = require('node:assert/strict');
  const { recipes } = await import('./vendor/recipes.mjs');
  const vendor = resolvePath(packagesDir, '../vendor');
  const aliases = {};
  const types = {};
  for (const [name, recipe] of Object.entries(recipes)) {
    const dir = recipe.dir ?? name;
    const manifest = require(path.join(vendor, dir, 'package.json'));
    assert.equal(manifest.name, recipe.package);
    assert.equal(manifest.version, recipe.version, name);
    for (const [specifier, target] of Object.entries(recipe.aliases ?? {}))
      aliases[specifier] = path.join(dir, target);
    for (const [specifier, target] of Object.entries(recipe.typeAliases ?? {}))
      types[specifier] = ['./vendor/' + path.join(dir, target)];
  }
  assert.deepEqual(require(path.join(vendor, 'aliases.json')), aliases);
  const { config } = ts.readConfigFile(resolvePath(packagesDir, '../tsconfig.json'), ts.sys.readFile);
  assert.deepEqual(Object.fromEntries(Object.entries(config.compilerOptions.paths).filter(([, paths]) => paths[0].startsWith('./vendor/'))), types);
}

function runtimeEdge(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    if (node.isTypeOnly || node.exportClause?.elements?.every(item => item.isTypeOnly))
      return;
    return node.moduleSpecifier;
  }
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require')))
    return node.arguments[0];
}

function checkEntrypoints(dir) {
  const manifest = require(path.join(dir, 'package.json'));
  for (const file of fs.readdirSync(dir).filter(name => /\.[cm]?js$/.test(name))) {
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(dir, file), 'utf8'), ts.ScriptTarget.Latest);
    function visit(node) {
      const specifier = runtimeEdge(node);
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const name = specifier.text;
        const pkg = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
        if (!name.startsWith('.') && !Module.isBuiltin(name) && pkg !== manifest.name && !manifest.dependencies?.[pkg])
          throw new Error(`${manifest.name}/${file} uses undeclared dependency ${name}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}

async function innerCheckDeps(root, directory = 'src') {
  console.log('Checking DEPS for ' + path.relative(packagesDir, root));
  /** @type {Map<string, Set<string>>} */
  const deps = new Map();
  const src = path.join(root, directory);

  let packageJSON;
  try {
    packageJSON = require(resolvePath(root, 'package.json'));
  } catch {
  }

  const errors = [];
  /** Flashwright: parse each package once, without following imports into another package's built bundles. */
  for (const file of listAllFiles(src)) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || /\.d\.[cm]?ts$/.test(file) || /\/(node_modules|bundles|tools\/skills)\//.test(file))
      continue;
    const text = fs.readFileSync(file, 'utf8');
    visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest), file, text);
  }

  if (errors.length) {
    for (const error of errors)
      console.log(error);
    console.log(`--------------------------------------------------------`);
    console.log(`Changing the project structure or adding new components?`);
    console.log(`Update DEPS in ${root}`);
    console.log(`--------------------------------------------------------`);
    process.exitCode = 1;
  }

  if (packageJSON) {
    for (const dep of peerDependencies)
      deps.delete(dep);
    /**
     * Vendored packages live in `bundles/utils/node_modules/` and are bridged
     * through utilsBundle. Per-file `node_modules/<pkg>` declarations in
     * DEPS.list authorize their use; skip the package.json dep check for them.
     */
    const { VENDORED_PACKAGES } = require('./build/utilsBundleMapping');
    for (const pkg of VENDORED_PACKAGES) {
      const top = pkg.startsWith('@') ? pkg.split('/').slice(0, 2).join('/') : pkg.split('/')[0];
      deps.delete(top);
    }
    for (const dep of [...deps.keys()]) {
      let resolved;
      try {
        resolved = require.resolve(dep, { paths: [root] });
      } catch {
        continue;
      }
      if (dep === resolved || !resolved.includes('node_modules'))
        deps.delete(dep);
    }
    for (const dep of Object.keys(packageJSON.dependencies || {}))
      deps.delete(dep);

    if (deps.size) {
      console.log('Dependencies are not declared in package.json:');
      for (const [dep, files] of deps) {
        console.log(`  ${dep}`);
        for (const file of files)
          console.log(`    ${path.relative(root, file)}`);
      }
      process.exitCode = 1;
    }
  }

  return packageJSON;

  function visit(node, fileName, text) {
    const specifier = runtimeEdge(node);
    if (specifier && ts.isStringLiteralLike(specifier)) {
      if (node.importClause) {
        if (node.importClause.isTypeOnly)
          return;
        if (!node.importClause.name && node.importClause.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
          if (node.importClause.namedBindings.elements.every(e => e.isTypeOnly))
            return;
        }
      }
      const importName = specifier.text;
      let importPath;
      if (importName.startsWith('.')) {
        importPath = resolvePath(path.dirname(fileName), importName);
      } else if (importName.startsWith('@')) {
        const tokens = importName.substring(1).split('/');
        const package = tokens[0];
        if (packages.has(package))
          importPath = packages.get(package) + tokens.slice(1).join('/');
      }

      const mergedDeps = calculateDeps(fileName);
      if (mergedDeps.includes('***'))
        return;
      if (importPath) {
        if (!fs.existsSync(importPath)) {
          if (fs.existsSync(importPath + '.ts'))
            importPath = importPath + '.ts';
          else if (fs.existsSync(importPath + '.tsx'))
            importPath = importPath + '.tsx';
          else if (fs.existsSync(importPath + '.d.ts'))
            importPath = importPath + '.d.ts';
        }

        if (!allowImport(fileName, importPath, mergedDeps))
          errors.push(`Disallowed import ${path.relative(root, importPath)} in ${path.relative(root, fileName)}`);
        return;
      }

      /**
       * Per-folder explicit allow-list: `node_modules/<importName>` in DEPS.list
       * declares the file may import that exact package specifier. When a
       * DEPS.list authorizes the dep, do NOT add it to the package.json
       * dependency check either — the per-file allowlist is the contract. This
       * also bypasses the strict-mode external-import rejection below.
       */
      if (mergedDeps.includes('node_modules/' + importName))
        return;

      if (mergedDeps.includes('"strict"') && !Module.isBuiltin(importName)) {
        errors.push(`Disallowed import ${specifier.text} in ${path.relative(root, fileName)}`);
        return;
      }

      const fullStart = node.getFullStart();
      const commentRanges = ts.getLeadingCommentRanges(text, fullStart);
      for (const range of commentRanges || []) {
          const comment = text.substring(range.pos, range.end);
          if (comment.includes('@no-check-deps'))
            return;
      }

      const topLevel = importName.startsWith('@')
          ? importName.split('/').slice(0, 2).join('/')
          : importName.split('/')[0];
      if (!deps.has(topLevel))
        deps.set(topLevel, new Set());
      deps.get(topLevel).add(fileName);

      if (!allowExternalImport(importName, packageJSON))
        errors.push(`Disallowed external dependency ${importName} from ${path.relative(root, fileName)}`);
    }
    ts.forEachChild(node, x => visit(x, fileName, text));
  }

  function calculateDeps(from) {
    const fromDirectory = path.dirname(from);
    let depsDirectory = fromDirectory;
    while (depsDirectory.startsWith(packagesDir) && !depsCache[depsDirectory] && !fs.existsSync(path.join(depsDirectory, 'DEPS.list')))
      depsDirectory = path.dirname(depsDirectory);
    if (!depsDirectory.startsWith(packagesDir))
      return [];

    let deps = depsCache[depsDirectory];
    if (!deps) {
      const depsListFile = path.join(depsDirectory, 'DEPS.list');
      deps = {};
      let group = [];
      for (const line of fs.readFileSync(depsListFile, 'utf-8').split('\n').filter(Boolean).filter(l => !l.startsWith('#'))) {
        const groupMatch = line.match(/\[(.*)\]/);
        if (groupMatch) {
          group = [];
          deps[groupMatch[1]] = group;
          continue;
        }
        if (line === '***')
          group.push('***');
        else if (line === '"strict"')
          group.push('"strict"');
        else if (line.startsWith('node_modules/'))
          group.push(line);
        else if (line.startsWith('@'))
          group.push(line.replace(/@([\w-]+)\/(.*)/, (_, arg1, arg2) => packages.get(arg1) + arg2));
        else
          group.push(resolvePath(depsDirectory, line));
      }
      depsCache[depsDirectory] = deps;
    }

    return [...(deps['*'] || []), ...(deps[path.relative(depsDirectory, from)] || [])]
  }

  function allowImport(from, to, mergedDeps) {
    const strict = mergedDeps.includes('"strict"');
    const fromDirectory = path.dirname(from);
    const toDirectory = isDirectory(to) ? to : path.dirname(to);
    if (to === toDirectory)
      to = path.join(to, 'index.ts');
    if (!strict && fromDirectory === toDirectory)
      return true;

    if (strict)
      return mergedDeps.includes(to) && calculateDeps(to).includes('"strict"');

    for (const dep of mergedDeps) {
      if (dep === '***')
        return true;
      if (to === dep || toDirectory === dep)
        return true;
      if (dep.endsWith('**')) {
        const parent = dep.substring(0, dep.length - 2);
        if (to.startsWith(parent))
          return true;
      }
    }
    return false;
  }

  function allowExternalImport(importName, packageJSON) {
    /** Only external imports are relevant. Files in src/web are bundled via webpack. */
    if (importName.startsWith('.') || (importName.startsWith('@') && !importName.startsWith('@playwright/')))
      return true;
    if (peerDependencies.includes(importName))
      return true;
    if (!packageJSON)
      return Module.isBuiltin(importName);
    const match = importName.match(/(@[\w-]+\/)?([^/]+)/);
    const dependency = match[1] ? match[1] + match[2] : match[2];
    if (Module.isBuiltin(importName))
      return true;
    return !!(packageJSON.dependencies || {})[dependency];
  }
}

function listAllFiles(dir) {
  const dirs = fs.readdirSync(dir, { withFileTypes: true });
  const result = [];
  dirs.forEach(d => {
    const res = resolvePath(dir, d.name);
    if (d.isDirectory())
      result.push(...listAllFiles(res));
    else
      result.push(res);
  });
  return result;
}

checkDeps().catch(e => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});

function isDirectory(dir) {
  return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
}
