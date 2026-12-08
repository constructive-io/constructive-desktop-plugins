import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PluginHost, PluginUploadAnswer, PluginUploadOptions } from '@constructive-desktop/plugin-sdk';

import { createStorageApi } from '../storage-api.ts';

type Call = { service: string; document: string; variables?: Record<string, unknown> };
type Answer = (call: Call) => unknown;

const USER = '00000000-0000-0000-0000-000000000002';
const DB = '028752cb-510b-1438-2f39-64534bd1cbd7';

function fakeHost(answer: Answer, put?: (url: string, file: Blob, options: PluginUploadOptions) => PluginUploadAnswer) {
  const calls: Call[] = [];
  const uploads: { url: string; file: Blob; options: PluginUploadOptions }[] = [];
  const host: PluginHost = {
    project: null,
    async graphql<T>(service: string, document: string, variables?: Record<string, unknown>): Promise<T> {
      const call = { service, document, variables };
      calls.push(call);
      return answer(call) as T;
    },
    async upload(url, file, options) {
      uploads.push({ url, file, options });
      return put ? put(url, file, options) : { status: 200, statusText: 'OK', body: '' };
    },
  };
  return { host, calls, uploads };
}

const file = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, bucketId: 'b1', key: `originals/${id}`, filename: 'a.pdf', mimeType: 'application/pdf', size: 3,
  status, rejectionReason: null as string | null, createdAt: '2026-12-08T00:00:00Z', ...extra,
});

const issued = {
  uploadUrl: 'http://s3.localhost/b/k?sig',
  uploadHeaders: { 'Content-Type': 'application/pdf', 'x-amz-checksum-sha256': 'x', 'x-amz-meta-upload-id': 'f1' },
  fileId: 'f1', key: 'k', deduplicated: false,
};

test('upload sends the issued URL and headers unchanged, then waits for the file to settle', async () => {
  let polls = 0;
  const { host, calls, uploads } = fakeHost(({ document }) => {
    if (document.includes('uploadFile(')) return { uploadFile: issued };
    if (document.includes('files(')) return { files: { nodes: [file('f1', (polls += 1) < 2 ? 'REQUESTED' : 'UPLOADED')] } };
    throw new Error(`unexpected ${document}`);
  });
  const api = createStorageApi(host, { pollMs: 1, timeoutMs: 1000 });
  const pdf = new File(['abc'], 'a.pdf', { type: 'application/pdf' });
  const result = await api.upload({ databaseId: DB, bucketKey: 'fbp-pilot', file: pdf });

  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].url, issued.uploadUrl);
  assert.equal(uploads[0].file, pdf);
  assert.deepEqual(uploads[0].options.headers, issued.uploadHeaders);
  assert.equal(result.status, 'UPLOADED');
  const request = calls.find(({ document }) => document.includes('uploadFile('))!;
  assert.deepEqual(request.variables?.input, {
    bucketKey: 'fbp-pilot', databaseId: DB, filename: 'a.pdf', contentType: 'application/pdf', size: 3,
    contentHash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  });
});

test('every request goes to storage or auth, and every mutation document starts with mutation', async () => {
  const { host, calls } = fakeHost(({ document }) => {
    if (document.includes('currentUser')) return { currentUser: { id: USER } };
    if (document.includes('createBucket(')) return { createBucket: { bucket: { id: 'b1', key: 'k', type: 'PRIVATE', isPublic: false, physicalName: null, createdAt: 't' } } };
    if (document.includes('buckets(')) return { buckets: { nodes: [{ id: 'b1', key: 'k', type: 'PRIVATE', isPublic: false, physicalName: 'phys', createdAt: 't' }] } };
    if (document.includes('uploadFile(')) return { uploadFile: { ...issued, deduplicated: true, uploadUrl: null, uploadHeaders: null } };
    if (document.includes('files(')) return { files: { nodes: [file('f1', 'UPLOADED')] } };
    throw new Error(`unexpected ${document}`);
  });
  const api = createStorageApi(host, { pollMs: 1, timeoutMs: 1000 });
  await api.createBucket({ databaseId: DB, key: 'k', isPublic: false });
  await api.upload({ databaseId: DB, bucketKey: 'k', file: new File(['abc'], 'a.txt', { type: 'text/plain' }) });

  for (const { service } of calls) assert.ok(['storage', 'auth'].includes(service), service);
  const mutations = calls.filter(({ document }) => /createBucket\(|uploadFile\(/.test(document));
  assert.equal(mutations.length, 2);
  for (const { document } of mutations) assert.match(document, /^\s*mutation\b/);
  assert.equal(
    (calls.find(({ document }) => document.includes('createBucket('))!.variables?.input as { bucket: Record<string, unknown> }).bucket.actorId,
    USER,
  );
});

test('createBucket waits until the platform gave the bucket a physical name', async () => {
  let reads = 0;
  const { host } = fakeHost(({ document }) => {
    if (document.includes('currentUser')) return { currentUser: { id: USER } };
    if (document.includes('createBucket(')) return { createBucket: { bucket: { id: 'b1', key: 'k', type: 'PUBLIC', isPublic: true, physicalName: null, createdAt: 't' } } };
    if (document.includes('buckets(')) return { buckets: { nodes: [{ id: 'b1', key: 'k', type: 'PUBLIC', isPublic: true, physicalName: (reads += 1) < 3 ? null : 'database-028752cb-k-1', createdAt: 't' }] } };
    throw new Error(`unexpected ${document}`);
  });
  const bucket = await createStorageApi(host, { pollMs: 1, timeoutMs: 1000 }).createBucket({ databaseId: DB, key: 'k', isPublic: true });
  assert.equal(bucket.physicalName, 'database-028752cb-k-1');
  assert.equal(reads, 3);
});

test('createBucket surfaces the API error and does not wait for a bucket', async () => {
  const { host, calls } = fakeHost(({ document }) => {
    if (document.includes('currentUser')) return { currentUser: { id: USER } };
    if (document.includes('createBucket(')) throw new Error('duplicate key value violates unique constraint');
    throw new Error(`unexpected ${document}`);
  });
  await assert.rejects(
    createStorageApi(host, { pollMs: 1, timeoutMs: 1000 }).createBucket({ databaseId: DB, key: 'k', isPublic: false }),
    /duplicate key/,
  );
  assert.equal(calls.some(({ document }) => document.includes('buckets(')), false);
});

test('a deduplicated upload sends no PUT', async () => {
  const { host, uploads } = fakeHost(({ document }) => {
    if (document.includes('uploadFile(')) return { uploadFile: { ...issued, deduplicated: true, uploadUrl: null, uploadHeaders: null } };
    if (document.includes('files(')) return { files: { nodes: [file('f1', 'UPLOADED')] } };
    throw new Error(`unexpected ${document}`);
  });
  const result = await createStorageApi(host, { pollMs: 1, timeoutMs: 1000 }).upload({
    databaseId: DB, bucketKey: 'k', file: new File(['abc'], 'a.pdf', { type: 'application/pdf' }),
  });
  assert.equal(uploads.length, 0);
  assert.equal(result.id, 'f1');
});

test("a refused PUT throws the store's answer", async () => {
  const { host } = fakeHost(
    ({ document }) => {
      if (document.includes('uploadFile(')) return { uploadFile: issued };
      throw new Error(`unexpected ${document}`);
    },
    () => ({ status: 403, statusText: 'Forbidden', body: '<Code>SignatureDoesNotMatch</Code>' }),
  );
  await assert.rejects(
    createStorageApi(host, { pollMs: 1, timeoutMs: 1000 }).upload({
      databaseId: DB, bucketKey: 'k', file: new File(['abc'], 'a.pdf', { type: 'application/pdf' }),
    }),
    (error: Error) => error.message.includes('403') && error.message.includes('SignatureDoesNotMatch'),
  );
});

test('waitForSettled returns a rejected file with its reason', async () => {
  const { host } = fakeHost(() => ({ files: { nodes: [file('f1', 'REJECTED', { rejectionReason: 'mime type not allowed' })] } }));
  const result = await createStorageApi(host, { pollMs: 1, timeoutMs: 1000 }).waitForSettled('f1');
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.rejectionReason, 'mime type not allowed');
});

test('waitForSettled times out with the file id', async () => {
  const { host } = fakeHost(() => ({ files: { nodes: [file('f9', 'REQUESTED')] } }));
  await assert.rejects(createStorageApi(host, { pollMs: 1, timeoutMs: 5 }).waitForSettled('f9'), /File f9 did not finish uploading/);
});

test('listFiles reads the bucket newest first', async () => {
  const { host, calls } = fakeHost(() => ({ files: { nodes: [file('f2', 'UPLOADED'), null, file('f1', 'REJECTED')], pageInfo: { hasNextPage: false, endCursor: null } } }));
  const rows = await createStorageApi(host).listFiles('b1');
  assert.deepEqual(rows.map(({ id }) => id), ['f2', 'f1']);
  assert.match(JSON.stringify(calls[0]), /CREATED_AT_DESC/);
});

test('a Desktop without plugin uploads gets a clear error before anything is requested', async () => {
  const calls: string[] = [];
  const host: PluginHost = {
    project: null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      calls.push(document);
      return {} as T;
    },
  };
  await assert.rejects(
    createStorageApi(host).upload({ databaseId: DB, bucketKey: 'k', file: new File(['abc'], 'a.pdf') }),
    /This Desktop cannot upload files from plugins/,
  );
  assert.equal(calls.length, 0);
});

test('a bucket that is created but not yet provisioned says so when the wait runs out', async () => {
  const { host } = fakeHost(({ document }) => {
    if (document.includes('currentUser')) return { currentUser: { id: USER } };
    if (document.includes('createBucket(')) return { createBucket: { bucket: { id: 'b1', key: 'k', type: 'PRIVATE', isPublic: false, physicalName: null, createdAt: 't' } } };
    if (document.includes('buckets(')) return { buckets: { nodes: [{ id: 'b1', key: 'k', type: 'PRIVATE', isPublic: false, physicalName: null, createdAt: 't' }] } };
    throw new Error(`unexpected ${document}`);
  });
  await assert.rejects(
    createStorageApi(host, { pollMs: 1, timeoutMs: 5 }).createBucket({ databaseId: DB, key: 'k', isPublic: false }),
    /Bucket k was created but is not provisioned yet/,
  );
});
