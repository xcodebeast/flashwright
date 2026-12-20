import assert from 'node:assert/strict';
import test from 'node:test';
import { packages, planRelease, verifyPublished } from './release-plan.mjs';

const upstream = '1.64.1';
const previous = upstream + '-flashwright.16';
const version = upstream + '-flashwright.17';
const commit = 'new';
function registry(count, tag) {
  return {
    upstream, commit,
    versions: name => packages.indexOf(name) < count ? [previous, version] : [previous],
    tagTarget: ref => ref === 'v' + previous ? 'old' : ref === 'v' + version ? tag : undefined,
  };
}

test('a retry resumes at each publish boundary, including a missing tag or GitHub release', () => {
  for (let count = 0; count <= packages.length; count++) {
    const state = registry(count);
    const expected = { version, tag: 'v' + version, toPublish: packages.slice(count) };
    assert.deepEqual(planRelease(state), expected);
    assert.deepEqual(planRelease({ ...state, requested: version }), expected);
  }
  assert.deepEqual(planRelease(registry(3, commit)).toPublish, []);
  assert.equal(planRelease({ ...registry(3, commit), commit: 'next' }).version, upstream + '-flashwright.18');
});

test('registry errors, unsafe version overrides and conflicting tags stop publication', () => {
  const state = registry(1);
  assert.throws(() => planRelease({ ...state, versions() { throw new Error('offline'); } }), /offline/);
  assert.throws(() => planRelease({ ...state, versions: () => [] }), /Missing npm versions/);
  for (const requested of [previous, upstream + '-flashwright.18', 'broken'])
    assert.throws(() => planRelease({ ...state, requested }), /Expected/);
  assert.throws(() => planRelease(registry(1, 'other')), /another commit/);
});

test('published files must match the local release record before continuing', () => {
  const name = packages[0];
  const record = { version, commit, integrities: { [name]: 'sha512-recorded' } };
  const manifest = { name, version, flashwrightCommit: commit, dist: { integrity: record.integrities[name] } };
  verifyPublished(name, manifest, record);
  for (const bad of [{ name: 'other' }, { version: previous }, { flashwrightCommit: 'old' }, { dist: { integrity: 'sha512-different' } }])
    assert.throws(() => verifyPublished(name, { ...manifest, ...bad }, record));
});
