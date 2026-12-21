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
 * Builds flashwright.dev: `bun site/build.ts [output folder]`. The landing page and its files are
 * copied as they are, and every page of navigation.ts becomes docs/<name>/index.html from its
 * Markdown. Links between pages are written as `page.md#heading`; the build fails when one of them
 * leads nowhere.
 */

import fs from 'fs';
import path from 'path';

import { highlight } from './highlight';
import { navigation } from './navigation';
import { escapeHtml, renderPage } from './template';
import { renderTimeline } from './timeline';

const siteUrl = 'https://flashwright.dev';
const siteDir = import.meta.dir;
const mediaDir = path.join(siteDir, '../docs/media');
const mediaFiles = ['race.mp4', 'race.gif', 'narrated-video.mp4', 'narrated-demo.mp4'];
const outputDir = path.resolve(process.argv[2] ?? '_site');

export type Page = {
  name: string;
  title: string;
  description: string;
  url: string;
  html: string;
  headings: { id: string; text: string }[];
  anchors: Set<string>;
};

function build() {
  fs.rmSync(outputDir, { recursive: true, force: true });
  copyPublicFiles();
  const pages = navigation.flatMap(group => group.pages).map(readPage);
  checkEveryPageIsListed(pages);
  checkLinks(pages);
  pages.forEach((page, index) => {
    const file = path.join(outputDir, page.url, 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, renderPage({ page, pages, previous: pages[index - 1], next: pages[index + 1], siteUrl }));
  });
  fs.writeFileSync(path.join(outputDir, 'sitemap.xml'), renderSitemap(['/', ...pages.map(page => page.url)]));
  console.log(`Built ${pages.length} pages in ${path.relative(process.cwd(), outputDir) || '.'}`);
}

function copyPublicFiles() {
  const isSource = (file: string) => /\.(ts|md)$/.test(file);
  fs.cpSync(siteDir, outputDir, { recursive: true, filter: file => !isSource(file) });
  fs.mkdirSync(path.join(outputDir, 'media'), { recursive: true });
  for (const name of mediaFiles) {
    fs.copyFileSync(path.join(mediaDir, name), path.join(outputDir, 'media', name));
  }
}

function readPage(name: string): Page {
  const source = fs.readFileSync(path.join(siteDir, 'docs', `${name}.md`), 'utf8');
  const { title, description, body } = parseFrontMatter(name, source);
  const html = renderMarkdown(body);
  const headings = [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map(([, id, text]) => ({ id, text }));
  const anchors = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id));
  return { name, title, description, url: name === 'index' ? '/docs/' : `/docs/${name}/`, html, headings, anchors };
}

function parseFrontMatter(name: string, source: string) {
  const match = source.match(/^---\ntitle: (.+)\ndescription: (.+)\n---\n([\s\S]*)$/);
  if (!match) {
    throw new Error(`${name}.md must start with a title and a description`);
  }
  const [, title, description, body] = match;
  return { title, description, body };
}

/** Code blocks are taken out first, because Bun's Markdown drops what follows the language, such as a title. */
function renderMarkdown(source: string): string {
  const blocks: string[] = [];
  const withoutBlocks = source.replace(/^```(\w+)(?: title="([^"]+)")?\n([\s\S]*?)^```$/gm, (_, language, title, content) => {
    blocks.push(renderBlock(language, title, content.trimEnd()));
    return `<div data-block="${blocks.length - 1}"></div>`;
  });
  return Bun.markdown
    .html(withoutBlocks, { headings: { ids: true } } as object)
    .replace(/<div data-block="(\d+)"><\/div>/g, (_, index) => blocks[+index])
    .replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, '</table></div>')
    .replace(/<h([23]) id="([^"]+)">(.*?)<\/h\1>/g, '<h$1 id="$2">$3<a class="anchor" href="#$2" aria-label="Link to this section">#</a></h$1>')
    .replace(/<h2 id="([^"]+)">(.*?)<a class="anchor".*?<\/a><\/h2>/g, '<h2 id="$1">$2</h2>')
    .replace(/href="([\w-]+)\.md(#[\w-]+)?"/g, (_, name, anchor = '') => `href="${name === 'index' ? '/docs/' : `/docs/${name}/`}${anchor}"`);
}

function renderBlock(language: string, title: string | undefined, content: string): string {
  if (language === 'timeline') {
    return renderTimeline(content);
  }
  if (language === 'facts') {
    return renderFacts(content);
  }
  const label = title ?? { bash: 'terminal', txt: 'output' }[language];
  const isRunnable = language !== 'txt' && language !== 'diff';
  const copy = isRunnable ? '<button class="copy" type="button">copy</button>' : '';
  const bar = label ? `<div class="code-bar"><span>${escapeHtml(label)}</span>${copy}</div>` : copy;
  return `<div class="code ${language}">${bar}<pre tabindex="0"><code>${highlight(language, content)}</code></pre></div>`;
}

/** Lines of `Name: value`, where the value may hold Markdown. */
function renderFacts(content: string): string {
  const facts = content.split('\n').map(line => {
    const [, name, value] = line.match(/^([^:]+): (.+)$/)!;
    const html = Bun.markdown.html(value).replace(/^<p>|<\/p>\n?$/g, '');
    return `<div><dt>${escapeHtml(name)}</dt><dd>${html}</dd></div>`;
  });
  return `<dl class="facts">${facts.join('')}</dl>`;
}

function checkEveryPageIsListed(pages: Page[]) {
  const listed = new Set(pages.map(page => page.name));
  const files = fs.readdirSync(path.join(siteDir, 'docs')).filter(file => file.endsWith('.md'));
  const missing = files.filter(file => !listed.has(file.slice(0, -'.md'.length)));
  if (missing.length) {
    throw new Error(`Not in navigation.ts: ${missing.join(', ')}`);
  }
}

function checkLinks(pages: Page[]) {
  const pageByUrl = new Map(pages.map(page => [page.url, page]));
  const landing = fs.readFileSync(path.join(siteDir, 'index.html'), 'utf8');
  const sources = [{ name: 'index.html', url: '/', html: landing }, ...pages];
  const broken = sources.flatMap(({ name, url, html }) => {
    const links = [...html.matchAll(/href="((?:\/docs\/|#)[^"]*)"/g)].map(([, link]) => link);
    return links
      .filter(link => name !== 'index.html' || link.startsWith('/docs/'))
      .filter(link => {
        const [target, anchor] = link.split('#');
        const page = pageByUrl.get(target || url);
        const isFile = !page && fs.existsSync(path.join(siteDir, target)) && fs.statSync(path.join(siteDir, target)).isFile();
        return !isFile && (!page || (anchor && !page.anchors.has(anchor)));
      })
      .map(link => `${name}: ${link}`);
  });
  if (broken.length) {
    throw new Error(`Broken links:\n  ${broken.join('\n  ')}`);
  }
}

function renderSitemap(urls: string[]): string {
  const entries = urls.map(url => `  <url>\n    <loc>${siteUrl}${url}</loc>\n  </url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('')}</urlset>\n`;
}

build();
