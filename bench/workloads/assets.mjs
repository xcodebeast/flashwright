/**
 * A small TypeScript playground with a real, large browser bundle. Minify and compress
 * once before any runner starts, so the server does no build work during a measurement.
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { transform } from 'esbuild';

const html = `<!doctype html><meta charset="utf-8"><title>Playground</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/v1/style.css">
<header><img src="/v1/logo.webp" width="32" alt=""> TypeScript playground</header>
<pre>Compiling...</pre><img src="/v1/poster.webp" width="480" alt="Example">
<script src="/v1/compiler.js"></script>
<script>
fetch('/api/example').then(response => response.json()).then(({ source }) => {
  document.querySelector('pre').textContent = ts.transpile(source, { target: ts.ScriptTarget.ES2020 });
});
</script>`;

const css = `
@font-face { font-family: Inter; src: url(/v1/inter.woff2) }
@font-face { font-family: JetBrains; src: url(/v1/mono.woff2) }
header { font: 24px Inter }
pre { font: 16px JetBrains; padding: 16px; background: #f1f4f8 }
`;

/**
 * One downstream link for the whole benchmark client, including parallel HTTP/1.1
 * sockets and workers. Reserve one chunk at a time so small responses can interleave.
 */
function remoteLink() {
  const rtt = Number(process.env.BENCH_ASSET_RTT_MS ?? 30);
  const mbps = Number(process.env.BENCH_ASSET_MBPS ?? 50);
  if (!Number.isFinite(rtt) || rtt < 0 || !Number.isFinite(mbps) || mbps <= 0)
    throw new Error('Expected a non-negative BENCH_ASSET_RTT_MS and positive BENCH_ASSET_MBPS');
  const bytesPerMs = mbps * 125;
  let active = 0;
  let deadline = 0;
  return async (response, body = '') => {
    await delay(rtt);
    if (response.destroyed)
      return;
    response.flushHeaders();
    if (typeof body === 'string')
      body = Buffer.from(body);
    /** Keep a single clock while busy so timer rounding doesn't accumulate per chunk. */
    if (!active)
      deadline = performance.now();
    ++active;
    while (body.length && !response.destroyed) {
      const chunk = body.subarray(0, 16 * 1024);
      body = body.subarray(chunk.length);
      deadline += chunk.length / bytesPerMs;
      const wait = deadline - performance.now();
      if (wait > 0)
        await delay(Math.ceil(wait));
      if (!response.destroyed)
        response.write(chunk);
    }
    --active;
    response.end();
  };
}

export async function startAssetServer() {
  const profile = process.env.BENCH_ASSET_NETWORK;
  if (profile && profile !== 'remote')
    throw new Error('Expected BENCH_ASSET_NETWORK=remote or unset');
  const send = profile ? remoteLink() : (response, body) => response.end(body);
  const source = await readFile(new URL(import.meta.resolve('typescript')), 'utf8');
  const compiler = await transform(source, { minify: true });
  const site = path => readFile(new URL('../../site/' + path, import.meta.url));
  const assets = new Map([
    ['/v1/compiler.js', ['application/javascript', gzipSync(compiler.code), 'gzip']],
    ['/v1/style.css', ['text/css', gzipSync(css), 'gzip']],
    ['/v1/inter.woff2', ['font/woff2', await site('fonts/inter-latin-wght-normal.woff2')]],
    ['/v1/mono.woff2', ['font/woff2', await site('fonts/jetbrains-mono-latin-wght-normal.woff2')]],
    ['/v1/logo.webp', ['image/webp', await site('logo.webp')]],
    ['/v1/poster.webp', ['image/webp', await site('race-poster.webp')]],
  ]);
  const example = JSON.stringify({ source: 'const answer: number = 42;' });
  const empty = () => ({ assets: 0, assetBytes: 0, html: 0, api: 0, bytes: 0 });
  let counts = empty();
  const server = createServer((request, response) => {
    const asset = assets.get(request.url);
    if (asset) {
      const [type, body, encoding] = asset;
      counts.assets++;
      counts.assetBytes += body.length;
      counts.bytes += body.length;
      if (encoding)
        response.setHeader('Content-Encoding', encoding);
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' });
      send(response, body);
    } else if (request.url === '/playground' || request.url === '/api/example') {
      const api = request.url === '/api/example';
      const body = api ? example : html;
      counts[api ? 'api' : 'html']++;
      counts.bytes += Buffer.byteLength(body);
      response.writeHead(200, { 'Content-Type': api ? 'application/json' : 'text/html', 'Cache-Control': 'no-store' });
      send(response, body);
    } else {
      response.writeHead(404);
      send(response);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    takeCounts() {
      const result = counts;
      counts = empty();
      return result;
    },
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
