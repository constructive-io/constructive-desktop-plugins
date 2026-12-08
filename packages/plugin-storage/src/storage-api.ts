import type { PluginHost, PluginUploadOptions } from '@constructive-desktop/plugin-sdk';
import type { storage } from '@constructive-io/sdk';
import type { Bucket as BucketRow, File as FileRow, FileStatus } from '@constructive-io/sdk/storage/orm/input-types';

import { createAuthClient, createStorageClient } from './graphql-adapter.ts';
import { settled, sha256Hex } from './storage-model.ts';

const bucketSelect = { id: true, key: true, type: true, isPublic: true, physicalName: true, createdAt: true } as const;
const fileSelect = {
  id: true, bucketId: true, key: true, filename: true, mimeType: true, size: true, status: true,
  rejectionReason: true, createdAt: true,
} as const;

export type Bucket = storage.InferSelectResult<BucketRow, typeof bucketSelect>;
export type StoredFile = storage.InferSelectResult<FileRow, typeof fileSelect> & { status: FileStatus };

const PAGE_SIZE = 100;
const present = <T>(row: T | null | undefined): row is T => row != null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createStorageApi(host: PluginHost, { pollMs = 1000, timeoutMs = 60_000 } = {}) {
  const db = createStorageClient(host);
  const authDb = createAuthClient(host);

  async function poll<T>(read: () => Promise<T>, done: (value: T) => boolean, failure: (seconds: number) => string): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (done(value)) return value;
      if (Date.now() >= deadline) throw new Error(failure(Math.round(timeoutMs / 1000)));
      await sleep(pollMs);
    }
  }

  async function readFile(id: string): Promise<StoredFile> {
    const { file } = await db.file.findOne({ id, select: fileSelect }).unwrap();
    if (!file) throw new Error(`File ${id} is not visible to this account.`);
    return file as StoredFile;
  }

  const api = {
    async currentUserId(): Promise<string> {
      const { currentUser } = await authDb.query.currentUser({ select: { id: true } }).unwrap();
      if (!currentUser) throw new Error('Sign in to your Constructive account to use Storage.');
      return currentUser.id;
    },

    async listBuckets(databaseId: string): Promise<Bucket[]> {
      const { buckets } = await db.bucket
        .findMany({ select: bucketSelect, where: { databaseId: { equalTo: databaseId } }, orderBy: ['CREATED_AT_DESC'], first: PAGE_SIZE })
        .unwrap();
      return buckets.nodes.filter(present);
    },

    // The INSERT enqueues the provision job itself; the bucket is ready once it has a physical name.
    async createBucket({ databaseId, key, isPublic }: { databaseId: string; key: string; isPublic: boolean }): Promise<Bucket> {
      const actorId = await api.currentUserId();
      const { createBucket } = await db.bucket
        .create({ select: bucketSelect, data: { databaseId, key, isPublic, type: isPublic ? 'PUBLIC' : 'PRIVATE', actorId } })
        .unwrap();
      const { id } = createBucket.bucket;
      return poll(
        async () => {
          const { bucket } = await db.bucket.findOne({ id, select: bucketSelect }).unwrap();
          if (!bucket) throw new Error(`Bucket ${key} is not visible to this account.`);
          return bucket;
        },
        (bucket) => !!bucket.physicalName,
        (seconds) =>
          `Bucket ${key} was created but is not provisioned yet after ${seconds} s. Refresh the bucket list in a moment.`,
      );
    },

    async listFiles(bucketId: string): Promise<StoredFile[]> {
      const { files } = await db.file
        .findMany({ select: fileSelect, where: { bucketId: { equalTo: bucketId } }, orderBy: ['CREATED_AT_DESC'], first: PAGE_SIZE })
        .unwrap();
      return files.nodes.filter(present) as StoredFile[];
    },

    waitForSettled(fileId: string): Promise<StoredFile> {
      return poll(() => readFile(fileId), (file) => settled(file.status), (seconds) => `File ${fileId} did not finish uploading in ${seconds} s.`);
    },

    async upload({
      databaseId,
      bucketKey,
      file,
      onProgress,
    }: {
      databaseId: string;
      bucketKey: string;
      file: File;
      onProgress?: PluginUploadOptions['onProgress'];
    }): Promise<StoredFile> {
      const put = host.upload;
      if (!put) throw new Error('This Desktop cannot upload files from plugins. Update Constructive Desktop.');
      const { uploadFile } = await db.mutation
        .uploadFile(
          {
            input: {
              bucketKey, databaseId, filename: file.name, contentType: file.type || 'application/octet-stream',
              size: file.size, contentHash: await sha256Hex(file),
            },
          },
          { select: { uploadUrl: true, uploadHeaders: true, fileId: true, key: true, deduplicated: true } },
        )
        .unwrap();
      if (!uploadFile) throw new Error('The storage service did not answer the upload.');
      if (!uploadFile.deduplicated) {
        if (!uploadFile.uploadUrl) throw new Error('The storage service issued no upload URL.');
        const answer = await put(uploadFile.uploadUrl, file, {
          headers: (uploadFile.uploadHeaders ?? {}) as Record<string, string>,
          ...(onProgress ? { onProgress } : {}),
        });
        if (answer.status < 200 || answer.status >= 300) {
          throw new Error(`The object store refused the upload (HTTP ${answer.status}): ${answer.body}`);
        }
      }
      return api.waitForSettled(uploadFile.fileId);
    },
  };
  return api;
}
