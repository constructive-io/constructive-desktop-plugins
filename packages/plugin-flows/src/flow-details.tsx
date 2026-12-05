import { cn } from '@constructive-io/ui';
import { Button } from '@constructive-io/ui/button';
import { Input } from '@constructive-io/ui/input';
import { Popover, PopoverContent, popoverSurfaceClass, PopoverTrigger } from '@constructive-io/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@constructive-io/ui/select';
import { Switch } from '@constructive-io/ui/switch';
import { Textarea } from '@constructive-io/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@constructive-io/ui/tooltip';
import { TooltipIconButton } from '@constructive-io/ui/workspace-kit';
import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP, plainValue } from '@fbp/spec';
import type { Edge, PortRef as EdgeEndpoint, Graph, Node, PortDef as Port, PropDef as PropDefinition } from '@fbp/spec';
import { RefreshCw, X } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

import { nodePorts } from './canvas-model';
import type { FunctionDefinition, Step } from './flows-api';
import { authoredName, boundaryField, declaredProps, edgeKey } from './graph-model';
import { duration, RunIcon } from './run-details';

export const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const GRAPHQL_TOKEN = /(#.*|"""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|[$@][_A-Za-z]\w*|\b(?:query|mutation|subscription|fragment|on|true|false|null)\b)/g;

function GraphqlDocument({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const highlight = useRef<HTMLPreElement>(null);
  const textStyle = 'whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm leading-5';
  return (
    <div className='relative rounded-md border border-input bg-background focus-within:border-ring'>
      <pre ref={highlight} aria-hidden='true' data-graphql-highlight
        className={textStyle + ' pointer-events-none absolute inset-0 overflow-hidden'}>
        {value.split(GRAPHQL_TOKEN).map((token, index) => index % 2 === 0 ? token : (
          <span key={index} className={
            token.startsWith('#') ? 'text-muted-foreground'
              : token.startsWith('"') ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-blue-700 dark:text-blue-400'
          }>{token}</span>
        ))}
        {'\n'}
      </pre>
      <Textarea
        unstyled
        className='relative block text-transparent caret-foreground [&>textarea]:block [&>textarea]:min-h-28 [&>textarea]:resize-y [&>textarea]:break-words [&>textarea]:px-3 [&>textarea]:py-2 [&>textarea]:font-mono [&>textarea]:text-sm [&>textarea]:leading-5'
        aria-label={label}
        rows={6}
        spellCheck={false}
        placeholder='query { … }'
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onScroll={({ currentTarget }) => {
          if (highlight.current) highlight.current.scrollTop = currentTarget.scrollTop;
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Tab' || event.shiftKey) return;
          event.preventDefault();
          const field = event.currentTarget;
          const start = field.selectionStart;
          onChange(value.slice(0, start) + '  ' + value.slice(field.selectionEnd));
          requestAnimationFrame(() => field.setSelectionRange(start + 2, start + 2));
        }}
      />
    </div>
  );
}

/** A value that a person can type into a node: one of its inputs, or a prop of its function. */
type Field = Pick<Port, 'name' | 'description' | 'optional' | 'schema'> &
  Pick<PropDefinition, 'type' | 'options' | 'default'>;

function text(value: unknown) {
  return value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
}

/** One readable line for any value. */
function summary(value: unknown) {
  if (Array.isArray(value)) return value.length === 1 ? '1 item' : `${value.length} items`;
  if (value && typeof value === 'object') return Object.keys(value).join(', ') || 'Empty';
  return text(value).slice(0, 120) || 'Empty';
}

function problem({ type, schema: given, description }: Field, value: unknown) {
  const schema = given as Record<string, any> | undefined;
  if (value == null || value === '') return;
  if (typeof value === 'number') {
    if (type === 'integer' && !Number.isInteger(value)) return 'Enter a whole number.';
    if (value < schema?.minimum) return `Enter ${schema.minimum} or more.`;
    if (value <= schema?.exclusiveMinimum) return `Enter more than ${schema.exclusiveMinimum}.`;
  }
  if (typeof value === 'string') {
    if ((type === 'uuid' || schema?.format === 'uuid') && !UUID.test(value)) return 'Enter a UUID.';
    if (schema?.format === 'uri' && !URL.canParse(value)) return 'Enter a full URL.';
    if (value.length < schema?.minLength) return `Enter ${schema.minLength} characters or more.`;
    if (schema?.pattern && !new RegExp(schema.pattern).test(value))
      return description ?? 'This step does not accept this value.';
  }
}

const textField =
  'text-xs [&>textarea]:block [&>textarea]:max-h-32 [&>textarea]:min-h-6.5 [&>textarea]:resize-none [&>textarea]:px-2 [&>textarea]:py-1 [&>textarea]:leading-4.5';

/** Says what is wrong with a field. It floats, so the rows under the pointer stay in place. */
function Problem({ children }: { children: ReactNode }) {
  return (
    <p className='pointer-events-none absolute inset-x-0 top-full z-10 mt-0.5 rounded-md bg-popover px-2 py-1 text-destructive opacity-0 shadow-card-lg transition-opacity duration-150 group-focus-within/field:opacity-100 group-hover/field:opacity-100'>
      {children}
    </p>
  );
}

/** JSON keeps the typed text until it can be read. `any` also takes plain text. */
function JsonField({ field, value, onChange }: { field: Field; value: unknown; onChange: (value: unknown) => void }) {
  const plain = field.type !== 'json' && field.type !== 'object' && field.type !== 'array';
  const [draft, setDraft] = useState<{ text: string; value: unknown; invalid?: boolean }>();
  const [editing, setEditing] = useState(false);
  const current = draft && Object.is(draft.value, value) ? draft : undefined;
  const invalid = !editing && !!current?.invalid;
  return (
    <>
      <Textarea
        size='sm'
        className={cn(textField, value !== null && typeof value === 'object' && 'font-mono')}
        aria-label={field.name}
        aria-invalid={invalid || undefined}
        placeholder={field.optional ? 'Optional' : plain ? undefined : 'JSON'}
        spellCheck={false}
        value={current?.text ?? (typeof value === 'object' && value ? JSON.stringify(value, null, 2) : text(value))}
        onBlur={() => setEditing(false)}
        onChange={({ target }) => {
          setEditing(true);
          let next: unknown;
          try {
            next = target.value.trim() ? JSON.parse(target.value) : undefined;
          } catch {
            if (!plain) {
              setDraft({ text: target.value, value, invalid: true });
              return;
            }
            next = target.value;
          }
          setDraft({ text: target.value, value: next });
          onChange(next);
        }}
      />
      {invalid && <Problem>Enter valid JSON.</Problem>}
    </>
  );
}

function ValueField({ field, value, onChange }: { field: Field; value: unknown; onChange: (value: unknown) => void }) {
  const [editing, setEditing] = useState(false);
  const type = field.type?.toLowerCase();
  const options: string[] | undefined = field.options ?? (field.schema?.enum as string[] | undefined);
  const placeholder = field.optional ? 'Optional' : undefined;
  if (type === 'boolean')
    return (
      <Switch
        aria-label={field.name}
        className='my-1'
        checked={value === true}
        onCheckedChange={(checked) => onChange(checked)}
      />
    );
  if (options || type === 'enum' || type === 'select')
    return (
      <Select value={text(value) || null} onValueChange={(next) => onChange(next ?? undefined)}>
        <SelectTrigger size='sm' aria-label={field.name} className='w-full min-w-0 text-xs'>
          <SelectValue placeholder={placeholder ?? 'Choose a value'} />
        </SelectTrigger>
        <SelectContent>
          {field.optional && <SelectItem value={null}>None</SelectItem>}
          {options?.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (!type || ['any', 'json', 'object', 'array'].includes(type))
    return <JsonField field={field} value={value} onChange={onChange} />;
  const error = editing ? undefined : problem(field, value);
  const control = {
    'aria-label': field.name,
    'aria-invalid': !!error || undefined,
    placeholder,
    value: text(value),
    onBlur: () => setEditing(false),
  };
  return (
    <>
      {type === 'number' || type === 'integer' ? (
        <Input
          {...control}
          size='sm'
          type='number'
          step='any'
          className='text-xs [&>input]:px-2'
          onChange={({ target }) => {
            setEditing(true);
            onChange(Number.isFinite(target.valueAsNumber) ? target.valueAsNumber : undefined);
          }}
        />
      ) : (
        <Textarea
          {...control}
          size='sm'
          className={textField}
          onChange={({ target }) => {
            setEditing(true);
            onChange(target.value);
          }}
        />
      )}
      {error && <Problem>{error}</Problem>}
    </>
  );
}

function Row({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  const name = <span className='max-w-full justify-self-start truncate leading-7 text-muted-foreground'>{label}</span>;
  return (
    <div className='grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-2'>
      {description ? (
        <Tooltip>
          <TooltipTrigger render={name} />
          <TooltipContent side='left' className='max-w-60'>
            {description}
          </TooltipContent>
        </Tooltip>
      ) : (
        name
      )}
      <div className='group/field relative min-w-0'>{children}</div>
    </div>
  );
}

/** A wire to another node. It opens that node. */
function Wire({ label, name, value, onOpen, onDelete }: {
  label: string;
  name: string;
  value?: unknown;
  onOpen: () => void;
  onDelete: () => void;
}) {
  return (
    <span className='group/wire relative flex h-7 max-w-full min-w-0 rounded-md bg-overlay-hover hover:bg-overlay-active'>
      <button
        type='button'
        aria-label={`Open ${name}`}
        className='flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left outline-none pointer-coarse:pr-8 focus-visible:ring-[3px] focus-visible:ring-ring/50'
        onClick={onOpen}
      >
        <span className={cn('shrink-0 truncate font-medium', value === undefined ? 'max-w-full' : 'max-w-3/5')}>{name}</span>
        <span className='truncate text-muted-foreground'>{value !== undefined && summary(value)}</span>
      </button>
      <Button
        size='icon-xs'
        variant='ghost'
        aria-label={`Delete ${label}`}
        className='absolute top-1 right-1 size-5 bg-popover text-muted-foreground opacity-0 group-hover/wire:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'
        onClick={onDelete}
      >
        <X aria-hidden='true' className='size-3.5' />
      </Button>
    </span>
  );
}

/** One line of a result. It opens the full value, so the card keeps its size. */
function Result({ name, value }: { name: string; value: unknown }) {
  if (value === undefined) return null;
  const full = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Show ${name}`}
        className='block h-7 w-full cursor-pointer truncate rounded-md px-2 text-left outline-none hover:bg-overlay-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 data-popup-open:bg-overlay-hover'
      >
        {summary(value)}
      </PopoverTrigger>
      <PopoverContent sideOffset={4} className={cn(popoverSurfaceClass, 'rounded-xl p-0')}>
        <pre className='max-h-72 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]'>
          {full}
        </pre>
      </PopoverContent>
    </Popover>
  );
}

/** The node's name, edited in place. Enter or leaving the field applies it. */
export function NodeName({ node, onRename }: { node: Node; onRename: (name: string) => void }) {
  const saved = authoredName(node);
  const [name, setName] = useState(saved);
  const field = boundaryField(node);
  function apply() {
    if (name !== saved) onRename(name);
  }
  return (
    <input
      aria-label={
        field === 'portName'
          ? 'Boundary port name'
          : field
            ? 'Boundary property name'
            : 'Node name'
      }
      title={node.type}
      className='-ml-1.5 h-7 w-full truncate rounded-md bg-transparent px-1.5 outline-none hover:bg-overlay-hover focus:bg-overlay-hover focus-visible:ring-[3px] focus-visible:ring-ring/50'
      value={name}
      onChange={(event) => setName(event.target.value)}
      onBlur={apply}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

const STEP_LABELS: Record<string, string> = {
  running: 'Running…', failed: 'Failed', timed_out: 'Timed out', cancelled: 'Stopped', unknown: 'Run ended first',
};

export function FlowDetails({
  graph,
  node,
  fn,
  steps,
  received,
  outputPreview,
  onValue,
  onDeleteEdge,
  onOpen,
}: {
  graph: Graph;
  node: Node;
  fn?: FunctionDefinition;
  /** What each node in this graph last did. */
  steps?: Map<string, Step>;
  /** The values that this graph last received on its own inputs. */
  received: Record<string, unknown>;
  outputPreview?: { result?: { value?: unknown; error?: string }; refresh: () => void };
  onValue: (field: Field, value: unknown) => void;
  onDeleteEdge: (key: string) => void;
  onOpen: (node: string) => void;
}) {
  const boundary = boundaryField(node);
  const { inputs, outputs } = nodePorts(graph, node, fn);
  const fields = new Map<string, Field>(inputs.map((port) => [port.name, port]));
  for (const { name, type } of node.props ?? []) if (!fields.has(name)) fields.set(name, { name, type });
  const settings = declaredProps(graph, node, fn?.props);
  for (const prop of settings)
    fields.set(prop.name, { ...fields.get(prop.name), ...prop });
  if (node.type === GRAPH_INPUT) {
    const valueType = node.props?.find(({ name }) => name === 'valueType')?.value;
    fields.set('value', { name: 'value', type: typeof valueType === 'string' ? valueType : 'any' });
  }
  fields.delete(boundary ?? '');
  // A graphOutput only passes on what its wire brings.
  if (node.type === GRAPH_OUTPUT) fields.set('value', { name: 'value' });

  const wiresTo = (port: string) =>
    graph.edges.filter(({ dst }) => dst.node === node.name && dst.port === port);
  // Set once, so a field does not disappear when a person empties it.
  const [folded, setFolded] = useState(() => {
    const empty = [...fields.values()].filter(
      ({ name, optional }) =>
        optional && !wiresTo(name).length && node.props?.find((prop) => prop.name === name)?.value == null,
    );
    return new Set(empty.length > 6 ? empty.map(({ name }) => name) : []);
  });
  const hidden = [...folded].filter((name) => !wiresTo(name).length);

  const step = steps?.get(node.name);
  const isStep = !boundary && !node.type.startsWith('const:');
  const output = step?.output as Record<string, unknown> | undefined;

  function lastValue({ node: name, port }: EdgeEndpoint) {
    const source = graph.nodes.find((other) => other.name === name);
    if (source?.type === GRAPH_INPUT) return received[authoredName(source)];
    const typed = plainValue(source?.props?.find((prop) => prop.name === port)?.value);
    if (typed != null && (source.type === GRAPH_PROP || source.type.startsWith('const:'))) return typed;
    return (steps?.get(name)?.output as Record<string, unknown> | undefined)?.[port];
  }

  function wire(edge: Edge, other: EdgeEndpoint, value?: unknown) {
    const key = edgeKey(edge);
    const peer = graph.nodes.find(({ name }) => name === other.node);
    return (
      <Wire
        key={key}
        label={`${edge.src.node}.${edge.src.port} → ${edge.dst.node}.${edge.dst.port}`}
        name={peer ? authoredName(peer) : other.node}
        value={value}
        onOpen={() => onOpen(other.node)}
        onDelete={() => onDeleteEdge(key)}
      />
    );
  }

  const leaving = (port: string) =>
    graph.edges.filter(({ src }) => src.node === node.name && src.port === port);

  return (
    <div className='space-y-4'>
      {outputPreview && (
        <section aria-label='Evaluated output' className='flex items-start gap-1 rounded-lg bg-muted py-1 pr-1 pl-3'>
          <pre className='h-16 min-w-0 flex-1 overflow-auto py-1.5 whitespace-pre-wrap [overflow-wrap:anywhere]'>
            {outputPreview.result
              ? outputPreview.result.error ?? (JSON.stringify(outputPreview.result.value, null, 2) ?? 'No output')
              : 'Not evaluated'}
          </pre>
          <TooltipIconButton label='Refresh output' extendHitArea={false} onClick={outputPreview.refresh}>
            <RefreshCw aria-hidden='true' className='size-3.5' />
          </TooltipIconButton>
        </section>
      )}
      {!!fields.size && (
        <div className='space-y-1'>
          {[...fields.values()].map((field) => {
            if (hidden.includes(field.name)) return null;
            const wires = wiresTo(field.name);
            const stored = node.props?.find(({ name }) => name === field.name);
            const value = stored ? plainValue(stored.value) : field.default;
            // An empty input is not sent. An empty setting is.
            const isSetting = settings.some(({ name }) => name === field.name);
            const set = (next: unknown) =>
              onValue(field, next === '' && !isSetting ? null : (next ?? null));
            const document =
              ['graphql:request', 'graphql/request'].includes(node.type) && field.name === 'document';
            if (document && !wires.length)
              return (
                <div key={field.name}>
                  <span className='leading-7 text-muted-foreground'>{field.name}</span>
                  <GraphqlDocument
                    label={field.name}
                    value={text(value)}
                    onChange={set}
                  />
                </div>
              );
            return (
              <Row key={field.name} label={field.name} description={field.description}>
                {wires.length ? (
                  <div className='space-y-1'>
                    {wires.map((edge) => wire(edge, edge.src, lastValue(edge.src)))}
                  </div>
                ) : node.type === GRAPH_OUTPUT && field.name === 'value' ? (
                  <span className='leading-7 text-muted-foreground'>Not connected</span>
                ) : (
                  <ValueField field={field} value={value} onChange={set} />
                )}
              </Row>
            );
          })}
          {!!hidden.length && (
            <button
              type='button'
              className='-mx-2 h-7 cursor-pointer rounded-md px-2 text-muted-foreground outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50'
              onClick={() => setFolded(new Set())}
            >
              Show {hidden.length} more
            </button>
          )}
        </div>
      )}
      {isStep ? (
        !!outputs.length && (
          <section aria-label='Result'>
            <div className='flex h-7 items-center gap-1.5'>
              <h3 className='flex-1 font-medium'>Result</h3>
              <span className='text-muted-foreground tabular-nums'>
                {!step ? 'Not run yet'
                  : step.status === 'completed' ? duration(step.durationMs)
                  : (STEP_LABELS[step.status] ?? 'Waiting…')}
              </span>
              {step && <RunIcon status={step.status} />}
            </div>
            {step?.error && <p className='pb-1 text-destructive [overflow-wrap:anywhere]'>{step.error}</p>}
            {outputs.map((port) => (
              <Row key={port.name} label={port.name} description={port.description}>
                <div className='flex min-h-7 items-start gap-1'>
                  <div className='min-w-0 flex-1'>
                    <Result name={port.name} value={output?.[port.name]} />
                  </div>
                  <div className='flex max-w-1/2 flex-col gap-1'>
                    {leaving(port.name).map((edge) => wire(edge, edge.dst))}
                  </div>
                </div>
              </Row>
            ))}
          </section>
        )
      ) : (
        outputs.some(({ name }) => leaving(name).length) && (
          <Row label='Goes to'>
            <div className='flex flex-wrap gap-1'>
              {outputs.flatMap(({ name }) => leaving(name)).map((edge) => wire(edge, edge.dst))}
            </div>
          </Row>
        )
      )}
    </div>
  );
}
