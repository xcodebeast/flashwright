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

import { CSharpLanguageGenerator } from './csharp';
import { JavaLanguageGenerator } from './java';
import { JavaScriptLanguageGenerator } from './javascript';
import { JsonlLanguageGenerator } from './jsonl';
import { PythonLanguageGenerator } from './python';

export function languageSet() {
  /**
   * Note: generators are ordered in the order of preference for each language.
   * For example, 'playwright-test' comes before 'javascript'.
   */
  return new Set([
    /** isPlaywrightTest */
    new JavaScriptLanguageGenerator(true),
    /** isPlaywrightTest */
    new JavaScriptLanguageGenerator(false),
    /** isAsync */
    /** isPytest */
    new PythonLanguageGenerator(false, true),
    /** isAsync */
    /** isPytest */
    new PythonLanguageGenerator(false, false),
    /** isAsync */
    /** isPytest */
    new PythonLanguageGenerator(true, false),
    new CSharpLanguageGenerator('mstest'),
    new CSharpLanguageGenerator('nunit'),
    new CSharpLanguageGenerator('xunit'),
    new CSharpLanguageGenerator('library'),
    new JavaLanguageGenerator('junit'),
    new JavaLanguageGenerator('library'),
    new JsonlLanguageGenerator(),
  ]);
}
