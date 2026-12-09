import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isUuid, settled, sha256Hex } from '../storage-model.ts';

test('isUuid accepts a database id and refuses anything else', () => {
  assert.equal(isUuid('028752cb-510b-1438-2f39-64534bd1cbd7'), true);
  assert.equal(isUuid(''), false);
  assert.equal(isUuid('storage1346'), false);
  assert.equal(isUuid('028752cb-510b-1438-2f39-64534bd1cbd7 '), false);
});

test('sha256Hex is the lowercase hex digest of the bytes', async () => {
  assert.equal(
    await sha256Hex(new Blob(['abc'])),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('settled is true once the platform has confirmed or refused the upload', () => {
  assert.equal(settled('REQUESTED'), false);
  assert.equal(settled('UPLOADED'), true);
  assert.equal(settled('PROCESSED'), true);
  assert.equal(settled('REJECTED'), true);
});
