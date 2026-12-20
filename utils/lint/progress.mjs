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

import path from 'node:path';
import ts from 'typescript';

/** Flashwright: keep the server cancellation check on the same type graph as the compiler. */
const config = ts.getParsedCommandLineOfConfigFile(
  'tsconfig.json',
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  }
);
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();

function isProgress(node) {
  const type = checker.getTypeAtLocation(node);
  return type.symbol?.name === 'Progress' || type.aliasSymbol?.name === 'Progress' || checker.typeToString(type) === 'Progress';
}

function member(call, name) {
  return (
    ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    call.expression.expression.text === name &&
    call.expression.name.text
  );
}

function needsProgress(call) {
  if (!ts.isCallExpression(call) || member(call, 'progress') || ['all', 'race', 'allSettled', 'any'].includes(member(call, 'Promise'))) {
    return false;
  }
  let root = call;
  while (
    ts.isCallExpression(root) &&
    ts.isPropertyAccessExpression(root.expression) &&
    ['then', 'catch', 'finally'].includes(root.expression.name.text)
  ) {
    root = root.expression.expression;
  }
  if (ts.isCallExpression(root) && root.arguments.length && isProgress(root.arguments[0])) {
    return false;
  }
  return checker.getTypeAtLocation(call).getProperty('then');
}

for (const source of program.getSourceFiles()) {
  const file = path.relative(process.cwd(), source.fileName).replaceAll('\\', '/');
  if (source.isDeclarationFile || !/^packages\/(playwright-core\/src\/server|utils)\//.test(file) || file.includes('/third_party/')) {
    continue;
  }
  function visit(node, check) {
    if (ts.isFunctionLike(node)) {
      check = node.parameters.some(p => ts.isIdentifier(p.name) && p.name.text === 'progress' && isProgress(p.name));
    }
    if (check && member(node, 'progress') === 'race') {
      check = false;
    }
    if (check && ts.isAwaitExpression(node) && needsProgress(ts.skipParentheses(node.expression))) {
      if (!/\/\*\* @progress-ignore [^\n]+\*\/\s*$/.test(source.text.slice(node.getFullStart(), node.getStart()))) {
        const { line, character } = source.getLineAndCharacterOfPosition(node.getStart());
        console.error(`${file}:${line + 1}:${character + 1} Pass progress as the first argument or wrap the call in progress.race().`);
        process.exitCode = 1;
      }
    }
    ts.forEachChild(node, child => visit(child, check));
  }
  visit(source, false);
}
