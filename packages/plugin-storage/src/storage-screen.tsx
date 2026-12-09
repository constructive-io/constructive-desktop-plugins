import { PluginEmptyState, PluginErrorState, PluginToolbar, usePluginHost } from '@constructive-desktop/plugin-sdk';
import { Button } from '@constructive-io/ui/button';
import { Input } from '@constructive-io/ui/input';
import { TableSurface, tableHeadClass, tableRowClass, ToneBadge, type Tone } from '@constructive-io/ui/workspace-kit';
import { Copy, RefreshCw, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { type Bucket, createStorageApi, type StoredFile } from './storage-api';
import { isUuid } from './storage-model';
import { useLoad } from './use-load';

const STATUS_TONE: Record<StoredFile['status'], Tone> = {
  REQUESTED: 'neutral',
  UPLOADED: 'success',
  PROCESSED: 'info',
  REJECTED: 'danger',
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function CopyButton({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <Button size='sm' variant='ghost' aria-label={`Copy ${label}`} title={value} onClick={() => void navigator.clipboard.writeText(value)}>
      <Copy aria-hidden='true' className='size-3.5' /> {label}
    </Button>
  );
}

function NewBucket({ create }: { create: (key: string, isPublic: boolean) => Promise<void> }) {
  const [key, setKey] = useState('');
  const [isPublic, setPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await create(key.trim(), isPublic);
      setKey('');
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className='flex flex-col gap-2 border-b border-border p-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input aria-label='New bucket key' placeholder='New bucket key' value={key} onChange={(event) => setKey(event.target.value)} className='w-48' />
        <label className='flex items-center gap-1 text-sm'>
          <input type='checkbox' checked={isPublic} onChange={(event) => setPublic(event.target.checked)} /> Public
        </label>
        <Button size='sm' disabled={busy || !key.trim()} onClick={() => void submit()}>
          {busy ? 'Creating…' : 'Create bucket'}
        </Button>
      </div>
      {error && <p role='alert' className='text-sm text-destructive'>{error}</p>}
    </div>
  );
}

function Files({ api, databaseId, bucket }: { api: ReturnType<typeof createStorageApi>; databaseId: string; bucket: Bucket }) {
  const [version, setVersion] = useState(0);
  const files = useLoad(() => api.listFiles(bucket.id), [api, bucket.id, version]);
  const picker = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setProgress(`Uploading ${file.name}…`);
    try {
      await api.upload({
        databaseId,
        bucketKey: bucket.key,
        file,
        onProgress: ({ percentage }) => setProgress(`Uploading ${file.name}… ${percentage}%`),
      });
    } catch (failure) {
      setError(message(failure));
    } finally {
      setProgress(null);
      setVersion((value) => value + 1);
    }
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <PluginToolbar>
        <span className='text-sm font-medium'>{bucket.key}</span>
        <span className='text-xs text-muted-foreground'>{bucket.physicalName ?? 'not provisioned yet'}</span>
        <CopyButton label='bucket_id' value={bucket.id} />
        <div className='ms-auto flex items-center gap-1.5'>
          <input
            ref={picker}
            type='file'
            hidden
            aria-label='File to upload'
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void upload(file);
            }}
          />
          <Button size='sm' disabled={!!progress} onClick={() => picker.current?.click()}>
            <Upload aria-hidden='true' className='size-3.5' /> Upload
          </Button>
          <Button size='sm' variant='ghost' aria-label='Refresh files' onClick={() => setVersion((value) => value + 1)}>
            <RefreshCw aria-hidden='true' className='size-3.5' />
          </Button>
        </div>
      </PluginToolbar>
      {progress && <p role='status' className='border-b border-border p-3 text-sm'>{progress}</p>}
      {error && <PluginErrorState message={error} />}
      {files.state === 'loading' && <p role='status' className='p-3 text-sm'>Loading files…</p>}
      {files.state === 'error' && <PluginErrorState message={files.message} onRetry={() => setVersion((value) => value + 1)} />}
      {files.state === 'ready' && files.value.length === 0 && <PluginEmptyState title='No files yet'>Upload one to get a file_id.</PluginEmptyState>}
      {files.state === 'ready' && files.value.length > 0 && (
        <div className='min-h-0 flex-1 overflow-auto p-3'>
          <TableSurface minWidth='48rem'>
            <thead className={tableHeadClass}>
              <tr>
                <th>File</th>
                <th>Status</th>
                <th>Type</th>
                <th>Size</th>
                <th>Created</th>
                <th>Copy</th>
              </tr>
            </thead>
            <tbody>
              {files.value.map((file) => (
                <tr key={file.id} className={tableRowClass}>
                  <td>{file.filename ?? file.key}</td>
                  <td>
                    <ToneBadge tone={STATUS_TONE[file.status]}>{file.status.toLowerCase()}</ToneBadge>
                    {file.rejectionReason && <p className='text-xs text-destructive'>{file.rejectionReason}</p>}
                  </td>
                  <td>{file.mimeType}</td>
                  <td>{file.size}</td>
                  <td>{file.createdAt ? new Date(file.createdAt).toLocaleString() : ''}</td>
                  <td>
                    <CopyButton label='file_id' value={file.id} />
                    <CopyButton label='key' value={file.key} />
                  </td>
                </tr>
              ))}
            </tbody>
          </TableSurface>
        </div>
      )}
    </div>
  );
}

export default function StorageScreen() {
  const host = usePluginHost();
  const api = useMemo(() => createStorageApi(host), [host]);
  const projectDatabase = host.project?.databaseId ?? '';
  const [typed, setTyped] = useState('');
  const databaseId = projectDatabase || (isUuid(typed.trim()) ? typed.trim() : '');
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const buckets = useLoad(() => (databaseId ? api.listBuckets(databaseId) : Promise.resolve([])), [api, databaseId, version]);
  const bucket = buckets.state === 'ready' ? buckets.value.find(({ id }) => id === selected) : undefined;

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <PluginToolbar>
        {projectDatabase ? (
          <span className='text-sm'>Database {projectDatabase}</span>
        ) : (
          <Input aria-label='Database ID' placeholder='Database ID' value={typed} onChange={(event) => setTyped(event.target.value)} className='w-80' />
        )}
        {!projectDatabase && typed.trim() && !databaseId && <span className='text-sm text-destructive'>Not a database ID.</span>}
        <Button size='sm' variant='ghost' aria-label='Refresh buckets' className='ms-auto' onClick={() => setVersion((value) => value + 1)}>
          <RefreshCw aria-hidden='true' className='size-3.5' />
        </Button>
      </PluginToolbar>
      {!databaseId ? (
        <PluginEmptyState title='Choose a database'>Open a project with a database, or enter a database ID.</PluginEmptyState>
      ) : (
        <div className='flex min-h-0 flex-1'>
          <div className='flex w-64 shrink-0 flex-col border-e border-border'>
            <NewBucket
              create={async (key, isPublic) => {
                try {
                  const created = await api.createBucket({ databaseId, key, isPublic });
                  setSelected(created.id);
                } finally {
                  // A bucket the wait gave up on still exists: list it either way.
                  setVersion((value) => value + 1);
                }
              }}
            />
            {buckets.state === 'loading' && <p role='status' className='p-3 text-sm'>Loading buckets…</p>}
            {buckets.state === 'error' && <PluginErrorState message={buckets.message} onRetry={() => setVersion((value) => value + 1)} />}
            {buckets.state === 'ready' && (
              <ul className='min-h-0 flex-1 overflow-y-auto p-1' aria-label='Buckets'>
                {buckets.value.map((row) => (
                  <li key={row.id}>
                    <Button
                      size='sm'
                      variant={row.id === selected ? 'secondary' : 'ghost'}
                      className='w-full justify-between'
                      onClick={() => setSelected(row.id)}
                    >
                      <span className='truncate'>{row.key}</span>
                      <span className='text-xs text-muted-foreground'>{row.isPublic ? 'public' : 'private'}</span>
                    </Button>
                  </li>
                ))}
                {buckets.value.length === 0 && <li className='p-2 text-sm text-muted-foreground'>No buckets yet.</li>}
              </ul>
            )}
          </div>
          {bucket ? (
            <Files key={bucket.id} api={api} databaseId={databaseId} bucket={bucket} />
          ) : (
            <PluginEmptyState title='Choose a bucket'>Pick a bucket to see and upload its files.</PluginEmptyState>
          )}
        </div>
      )}
    </div>
  );
}
