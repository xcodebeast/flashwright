import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const packages = ['flashwright-core', 'flashwright', 'flashwright-test'];

export function integrity(file) {
  return 'sha512-' + createHash('sha512').update(readFileSync(file)).digest('base64');
}

/** Only a completed release on another commit permits advancing the sequence. */
export function planRelease({ upstream, commit, requested, versions, tagTarget }) {
  const prefix = upstream + '-flashwright.';
  const published = new Map();
  let highest = 0;
  for (const name of packages) {
    const list = versions(name);
    assert.ok(Array.isArray(list) && list.length && list.every(v => typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v)), `Missing npm versions for ${name}`);
    published.set(name, list);
    for (const version of list) {
      if (version.startsWith(prefix) && /^[1-9]\d*$/.test(version.slice(prefix.length)))
        highest = Math.max(highest, Number(version.slice(prefix.length)));
    }
  }
  const latest = prefix + highest;
  const missing = version => packages.filter(name => !published.get(name).includes(version));
  const target = highest ? tagTarget('v' + latest) : undefined;
  const resume = highest && (missing(latest).length || !target || target === commit);
  const version = resume ? latest : prefix + (highest + 1);
  assert.ok(!requested || requested === version, `Expected ${version}, received ${requested}. Check the registry and release tags.`);
  const tag = 'v' + version;
  const existing = resume ? target : tagTarget(tag);
  assert.ok(!existing || existing === commit, `${tag} points at another commit`);
  return { version, tag, toPublish: missing(version) };
}

export function verifyPublished(name, manifest, record) {
  assert.ok(record.integrities[name]);
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, record.version);
  assert.equal(manifest.flashwrightCommit, record.commit, `${name} came from another commit`);
  assert.equal(manifest.dist?.integrity, record.integrities[name], `${name} differs from the packed tarball`);
}
