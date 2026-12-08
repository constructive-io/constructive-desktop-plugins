import type { FileStatus } from '@constructive-io/sdk/storage/orm/input-types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** The SHA-256 the upload is checked against (`contentHash`), as lowercase hex. */
export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** True once the platform's confirm step has decided: the bytes were accepted or refused. */
export function settled(status: FileStatus): boolean {
  return status !== 'REQUESTED';
}
