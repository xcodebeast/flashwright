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

/** The HTML around each documentation page. */

import { navigation } from './navigation';

import type { Page } from './build';

type PageContext = { page: Page; pages: Page[]; previous?: Page; next?: Page; siteUrl: string };

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderPage({ page, pages, previous, next, siteUrl }: PageContext): string {
  const title = escapeHtml(`${page.title} | Flashwright`);
  const description = escapeHtml(page.description);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${siteUrl}${page.url}">
<meta name="theme-color" content="#030604">
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/docs/docs.css">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Flashwright">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${siteUrl}${page.url}">
<meta property="og:image" content="${siteUrl}/og.png">
<meta name="twitter:card" content="summary_large_image">
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header>
  <div class="bar">
    <a class="brand" href="/"><img src="/logo-mark.png" width="36" height="36" alt="">&lt;Flashwright /&gt;</a>
    <nav aria-label="Main">
      <a href="/docs/" aria-current="true">Docs</a>
      <a class="sm-hide" href="/#compare">Benchmarks</a>
      <a href="https://github.com/xcodebeast/flashwright">GitHub</a>
    </nav>
  </div>
</header>
<div class="layout">
  <details class="menu">
    <summary>All pages</summary>
    ${renderNavigation(page, pages)}
  </details>
  <div class="sidebar">${renderNavigation(page, pages)}</div>
  <main id="content">
    <h1>${escapeHtml(page.title)}</h1>
    <p class="lead">${description}</p>
${page.html}
    ${renderNeighbours(previous, next)}
    <p class="edit"><a href="https://github.com/xcodebeast/flashwright/edit/main/site/docs/${page.name}.md">Edit this page on GitHub</a></p>
  </main>
  ${renderContents(page)}
</div>
<script>
document.querySelector('.sidebar [aria-current]').scrollIntoView({ block: 'nearest', behavior: 'instant' });
for (const button of document.querySelectorAll('.copy')) {
  button.addEventListener('click', async () => {
    const code = button.closest('.code').querySelector('code').textContent;
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = 'copied';
    } catch {
      button.textContent = 'select to copy';
    }
    setTimeout(() => button.textContent = 'copy', 1500);
  });
}
</script>
</body>
</html>
`;
}

function renderNavigation(current: Page, pages: Page[]): string {
  const groups = navigation.map(group => {
    const links = group.pages.map(name => {
      const page = pages.find(page => page.name === name)!;
      return `<li><a href="${page.url}"${page === current ? ' aria-current="page"' : ''}>${escapeHtml(page.title)}</a></li>`;
    });
    return `<p>${escapeHtml(group.title)}</p><ul>${links.join('')}</ul>`;
  });
  return `<nav aria-label="Documentation">${groups.join('')}</nav>`;
}

function renderContents(page: Page): string {
  if (page.headings.length < 2) {
    return '';
  }
  const links = page.headings.map(({ id, text }) => `<li><a href="#${id}">${text}</a></li>`);
  return `<aside class="contents"><nav aria-label="On this page"><p>On this page</p><ul>${links.join('')}</ul></nav></aside>`;
}

function renderNeighbours(previous: Page | undefined, next: Page | undefined): string {
  const link = (page: Page | undefined, className: string, label: string) =>
    page ? `<a class="${className}" href="${page.url}"><small>${label}</small>${escapeHtml(page.title)}</a>` : '<span></span>';
  return `<nav class="neighbours" aria-label="Previous and next page">${link(previous, 'previous', 'Previous')}${link(next, 'next', 'Next')}</nav>`;
}
