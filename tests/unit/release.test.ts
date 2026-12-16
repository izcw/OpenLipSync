import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextVersion, release } from '../../scripts/release.mts';

test('decimal releases carry and all published versions agree', () => {
  assert.equal(nextVersion('1.0.0'), '1.0.1');
  assert.equal(nextVersion('1.0.9'), '1.1.0');
  assert.equal(nextVersion('1.9.9'), '2.0.0');
  assert.throws(() => nextVersion('1.0.10'));
  assert.match(release(), /^\d+\.\d\.\d$/);
});
