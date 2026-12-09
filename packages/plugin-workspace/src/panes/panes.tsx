import {
  ChevronRight,
  FileCode,
  Folder,
  FolderTree,
  GitCompare,
  Globe,
  ListTree,
  ScanSearch,
  MessageSquare,
  ScrollText,
  TerminalSquare,
} from 'lucide-react';
import {
  type ComponentType,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from 'react';

import { listDir, readFile } from '../fs.ts';
import { keyOf } from '../keys.ts';
import {
  ACTIVE,
  allPanes,
  labelOf,
  leaderOf,
  outline,
  selectionOf,
  type PaneEntry,
  type WorkspaceState,
} from '../model.ts';
import type { WorkspaceStore } from '../store.ts';
import { Console } from './console.tsx';
import {
  EmptyState,
  KeyValueList,
  Panel,
} from '@constructive-io/ui/workspace-kit';
import { Input } from '@constructive-io/ui/input';
import { CodeEditor } from './code-editor.tsx';

export type PaneProps = { store: WorkspaceStore; pane: PaneEntry };
export type PaneDefinition = {
  title: string;
  icon: ComponentType<{ className?: string }>;
  Visual: ComponentType<PaneProps>;
  // Initialize saved pane content within insert/split's one undo step,
  // rather than creating state from a renderer mount effect.
  initialize?(state: WorkspaceState, pane: PaneEntry): WorkspaceState;
  // What the terminal renderer prints for the same pane. A pane without it
  // has only its visual view.
  text?(props: PaneProps): string;
  // At most one in the workspace: opened by its extension's command, not by
  // insert or split.
  single?: boolean;
  // A live host surface supplies its own header in full-window mode.
  surfaceId?: string;
};

const CHANGES = [
  { status: 'M', path: '/workspace/apps/web/src/orders.tsx' },
  { status: 'A', path: '/workspace/apps/web/src/routes.tsx' },
  { status: 'M', path: '/workspace/packages/db/schema.sql' },
];

const changesIn = (cwd = '/workspace') =>
  CHANGES.filter((change) => change.path.startsWith(cwd));
const relative = (path: string, cwd = '/workspace') =>
  path.slice(cwd.length + 1) || path;

function Row({
  onClick,
  onDoubleClick,
  selected,
  children,
}: {
  onClick?: () => void;
  onDoubleClick?: () => void;
  selected?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? 'bg-primary/10 text-primary' : ''}`}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {children}
    </button>
  );
}

function Tree({
  path,
  depth,
  open,
  selected,
}: {
  path: string;
  depth: number;
  // A click previews the file; a double click keeps it open.
  open(path: string, keep: boolean): void;
  selected: string[];
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <>
      {listDir(path).map((entry) => (
        <div key={entry.path} style={{ paddingLeft: depth * 12 }}>
          <Row
            onClick={() =>
              entry.dir
                ? setExpanded((all) => ({
                    ...all,
                    [entry.path]: !all[entry.path],
                  }))
                : open(entry.path, false)
            }
            onDoubleClick={() => !entry.dir && open(entry.path, true)}
            selected={selected.includes(entry.path)}
          >
            {entry.dir ? (
              <ChevronRight
                className={`size-3 ${expanded[entry.path] ? 'rotate-90' : ''}`}
              />
            ) : (
              <FileCode className="size-3 text-muted-foreground" />
            )}
            {entry.name}
          </Row>
          {entry.dir && expanded[entry.path] && (
            <Tree path={entry.path} depth={1} open={open} selected={selected} />
          )}
        </div>
      ))}
    </>
  );
}

function Explorer({ store, pane }: PaneProps) {
  const cwd = pane.context.cwd ?? '/workspace';
  const act = (name: string, path: string) =>
    store.dispatch(
      { name, args: { path } },
      { focus: pane.address, source: 'click' }
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-1.5">
      {listDir(cwd).length === 0 && (
        <EmptyState
          icon={FolderTree}
          title="This folder is empty"
          description="Choose another folder, or use a layout above to explore the sample workspace."
        />
      )}
      {cwd !== '/' && (
        <Row onClick={() => act('ide.cd', '..')}>
          <Folder className="size-3 text-muted-foreground" />
          ..
        </Row>
      )}
      <Tree
        key={cwd}
        path={cwd}
        depth={0}
        selected={selectionOf(store.getSnapshot(), pane)}
        open={(path, keep) => {
          const from = { focus: pane.address, source: 'click' };
          store.dispatch(
            {
              name: 'pane.select',
              args: { paths: [path], target: pane.address },
            },
            from
          );
          store.dispatch(
            {
              name: 'ide.open',
              args: keep ? { path } : { path, preview: true },
            },
            from
          );
        }}
      />
    </div>
  );
}

// Unsaved text, one buffer per file, shared by every view of that file.
// A pane with no file keeps its own buffer.
const drafts = new Map<string, string>();
const watchers = new Set<() => void>();
const watch = (notify: () => void) => {
  watchers.add(notify);
  return () => {
    watchers.delete(notify);
  };
};
const bufferOf = (pane: PaneEntry) => pane.context.resource?.id ?? pane.id;
const textOf = (pane: PaneEntry) =>
  drafts.get(bufferOf(pane)) ??
  readFile(pane.context.resource?.id ?? '') ??
  `// ${pane.context.resource?.id ?? 'No file'}\n`;

function Editor({ pane }: PaneProps) {
  const text = useSyncExternalStore(watch, () => textOf(pane));
  return (
    <CodeEditor
      path={pane.context.resource?.id ?? ''}
      value={text}
      onChange={(value) => {
        drafts.set(bufferOf(pane), value);
        watchers.forEach((notify) => notify());
      }}
    />
  );
}

function Preview({ pane }: PaneProps) {
  const url = pane.context.resource?.id ?? 'http://localhost:3000';
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="shrink-0 break-all border-b border-dashed border-border bg-muted/40 px-3 py-2 font-mono text-xs text-muted-foreground">
        {url}
      </div>
      <EmptyState
        icon={Globe}
        title="Preview your app here"
        description={`This is a sample preview for ${url}. No page is loaded in this demo.`}
        className="my-auto"
      />
    </div>
  );
}

function Chat() {
  const [messages, setMessages] = useState([
    {
      from: 'agent',
      text: 'I added a limit to the orders list. Want the diff side by side?',
    },
  ]);
  const [draft, setDraft] = useState('');
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-[13px] leading-5">
        {messages.map((message, index) => (
          <p
            key={index}
            className={`max-w-[90%] rounded-xl px-3 py-2 ${message.from === 'you' ? 'ml-auto bg-primary text-primary-foreground' : 'bg-muted/70'}`}
          >
            {message.text}
          </p>
        ))}
      </div>
      <Input
        aria-label="Message"
        className="m-3 w-auto text-xs"
        placeholder="Message the agent"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (keyOf(event) !== 'enter' || !draft.trim()) return;
          setMessages((all) => [...all, { from: 'you', text: draft }]);
          setDraft('');
        }}
      />
    </div>
  );
}

function Changes({ store, pane }: PaneProps) {
  const cwd = pane.context.cwd ?? '/workspace';
  const changes = changesIn(cwd);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-1.5">
      {changes.length === 0 && (
        <EmptyState
          icon={GitCompare}
          title="All caught up"
          description={`No changes in ${cwd}. Changed files will appear here.`}
        />
      )}
      {changes.map((change) => (
        <Row
          key={change.path}
          onClick={() =>
            store.dispatch(
              { name: 'ide.open', args: { path: change.path } },
              { focus: pane.address, source: 'click' }
            )
          }
        >
          <span className="w-3 font-mono text-primary">{change.status}</span>
          {relative(change.path, cwd)}
        </Row>
      ))}
    </div>
  );
}

// What the process a pane follows is showing: Airpage's Properties panel.
function Properties({ store, pane }: PaneProps) {
  const state = store.getSnapshot();
  const leader = leaderOf(state, pane);
  if (!leader || leader.id === pane.id)
    return (
      <EmptyState
        icon={ScanSearch}
        title="Nothing to follow yet"
        description="Use a pane, or run “follow active” here, to see its folder, file and selection."
      />
    );
  const selection = selectionOf(state, pane);
  const files = [
    ...new Set([
      ...selection,
      ...(leader.context.resource?.kind === 'file'
        ? [leader.context.resource.id]
        : []),
    ]),
  ];
  return (
    <div
      className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-xs"
      data-follows={leader.address}
    >
      <Panel
        title={labelOf(leader)}
        description={
          pane.context.process === ACTIVE
            ? 'The process in use'
            : 'The process this pane is pinned to'
        }
      >
        <KeyValueList
          items={[
            { key: 'pane', label: 'Pane', value: leader.address },
            { key: 'kind', label: 'Kind', value: leader.kind },
            {
              key: 'cwd',
              label: 'Folder',
              value: leader.context.cwd ?? 'None',
            },
            {
              key: 'resource',
              label: 'Showing',
              value: leader.context.resource?.id ?? 'Nothing',
            },
            {
              key: 'selection',
              label: 'Selected',
              value: selection.join(', ') || 'Nothing',
            },
          ]}
        />
      </Panel>
      {files.map((path) => {
        const text = readFile(path);
        return (
          <Panel key={path} title={path.split('/').at(-1)} description={path}>
            <KeyValueList
              items={[
                {
                  key: 'lines',
                  label: 'Lines',
                  value: String(text?.trimEnd().split('\n').length ?? 0),
                },
                {
                  key: 'size',
                  label: 'Characters',
                  value: String(text?.length ?? 0),
                },
              ]}
            />
          </Panel>
        );
      })}
    </div>
  );
}

const logText = (store: WorkspaceStore) =>
  store
    .log()
    .map(
      (entry) =>
        `${entry.ok ? ' ' : '!'} ${entry.source.padEnd(8)} ${JSON.stringify(entry.command)}${entry.ok || !entry.output ? '' : `\n    ${entry.output}`}`
    )
    .join('\n');

function Log({ store }: PaneProps) {
  if (!store.log().length)
    return (
      <EmptyState
        icon={ScrollText}
        title="No commands yet"
        description="Use the command line or a pane action to see its history here."
      />
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3">
      <Panel title="Command history">
        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-muted-foreground">
          {logText(store)}
        </pre>
      </Panel>
    </div>
  );
}

function Outline({ store }: PaneProps) {
  const state = store.getSnapshot();
  return (
    <div className="min-h-0 flex-1 overflow-auto p-1.5">
      {allPanes(state.graph).map((entry) => (
        <Row
          key={entry.address}
          onClick={() =>
            store.dispatch(
              { name: 'pane.focus', args: { target: entry.address } },
              { source: 'click' }
            )
          }
        >
          <span
            className={`font-mono ${state.view.focus === entry.address ? 'text-primary' : ''}`}
          >
            {entry.address}
          </span>
          <span className="text-muted-foreground">{entry.kind}</span>
        </Row>
      ))}
    </div>
  );
}

function Terminal({ store, pane }: PaneProps) {
  return (
    <Console
      store={store}
      pane={pane}
      intro={'Type "help". Tab completes. Each pane has its own folder.'}
    />
  );
}

export const PANES: Record<string, PaneDefinition> = {
  explorer: {
    title: 'Explorer',
    icon: FolderTree,
    Visual: Explorer,
    text: ({ pane }) =>
      listDir(pane.context.cwd ?? '/workspace')
        .map((entry) => (entry.dir ? `${entry.name}/` : entry.name))
        .join('\n'),
  },
  editor: {
    title: 'Editor',
    icon: FileCode,
    Visual: Editor,
    text: ({ pane }) =>
      textOf(pane)
        .trimEnd()
        .split('\n')
        .map((line, index) => `${String(index + 1).padStart(3)}  ${line}`)
        .join('\n'),
  },
  terminal: {
    title: 'Terminal',
    icon: TerminalSquare,
    Visual: Terminal,
    text: () => '',
  },
  preview: {
    title: 'Preview',
    icon: Globe,
    Visual: Preview,
    text: ({ pane }) =>
      `GET ${pane.context.resource?.id ?? 'http://localhost:3000'}\n200 OK  text/html`,
  },
  chat: {
    title: 'Chat',
    icon: MessageSquare,
    Visual: Chat,
    text: () => 'agent: I added a limit to the orders list.',
  },
  changes: {
    title: 'Changes',
    icon: GitCompare,
    Visual: Changes,
    text: ({ pane }) =>
      changesIn(pane.context.cwd)
        .map(
          (change) =>
            `${change.status}  ${relative(change.path, pane.context.cwd)}`
        )
        .join('\n') || 'nothing to commit',
  },
  log: {
    title: 'Command log',
    icon: ScrollText,
    Visual: Log,
    text: ({ store }) => logText(store),
  },
  properties: {
    title: 'Properties',
    icon: ScanSearch,
    Visual: Properties,
    text: ({ store, pane }) => {
      const state = store.getSnapshot();
      const leader = leaderOf(state, pane);
      return leader
        ? [
            `pane      ${leader.address}`,
            `folder    ${leader.context.cwd ?? ''}`,
            `showing   ${leader.context.resource?.id ?? ''}`,
            `selected  ${selectionOf(state, pane).join(', ')}`,
          ].join('\n')
        : 'Nothing to follow.';
    },
  },
  outline: {
    title: 'Outline',
    icon: ListTree,
    Visual: Outline,
    text: ({ store }) => outline(store.getSnapshot().graph, '/').join('\n'),
  },
};

export function PaneBody(
  props: PaneProps & { definitions?: Record<string, PaneDefinition> }
) {
  const definition = (props.definitions ?? PANES)[props.pane.kind];
  if (!definition)
    return (
      <EmptyState
        icon={ListTree}
        title="Pane unavailable"
        description={`No plugin is registered for “${props.pane.kind}”. Close this pane and choose an available one.`}
      />
    );
  if (
    props.pane.context.renderer === 'terminal' &&
    props.pane.kind !== 'terminal' &&
    definition.text
  )
    return (
      <Console
        store={props.store}
        pane={props.pane}
        intro={definition.text(props)}
      />
    );
  return <definition.Visual {...props} />;
}
