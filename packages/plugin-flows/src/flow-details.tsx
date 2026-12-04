import { cn } from '@constructive-io/ui';
import { Button } from '@constructive-io/ui/button';
import { Input } from '@constructive-io/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@constructive-io/ui/select';
import { Switch } from '@constructive-io/ui/switch';
import { Textarea } from '@constructive-io/ui/textarea';
import { TooltipIconButton } from '@constructive-io/ui/workspace-kit';
import type { Graph, Node, PropDefinition } from '@fbp/types';
import { RefreshCw, X } from 'lucide-react';
import { useRef, useState } from 'react';

import { authoredName, boundaryField, edgeKey } from './graph-model';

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

function Property({
  definition,
  value,
  document,
  onChange,
}: {
  definition: PropDefinition;
  value: unknown;
  document: boolean;
  onChange: (value: unknown) => void;
}) {
  const text =
    value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  switch (definition.type?.toLowerCase()) {
    case 'boolean':
      return (
        <Switch
          aria-label={definition.name}
          className='justify-self-end'
          checked={value === true}
          onCheckedChange={(checked) => onChange(checked)}
        />
      );
    case 'number':
      return (
        <Input
          size='sm'
          type='number'
          step='any'
          aria-label={definition.name}
          value={text}
          onChange={(event) =>
            onChange(
              Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : null,
            )
          }
        />
      );
    case 'enum':
    case 'select':
      return (
        <Select value={text} onValueChange={onChange}>
          <SelectTrigger size='sm' aria-label={definition.name} className='w-full min-w-0'>
            <SelectValue placeholder='Choose a value' />
          </SelectTrigger>
          <SelectContent>
            {(definition.options ?? []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    default:
      return document ? (
        <GraphqlDocument label={definition.name} value={text} onChange={onChange} />
      ) : (
        <Input
          size='sm'
          aria-label={definition.name}
          value={text}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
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

export function FlowDetails({
  graph,
  node,
  definitions,
  outputPreview,
  onProperty,
  onDeleteEdge,
}: {
  graph: Graph;
  node: Node;
  definitions: PropDefinition[];
  outputPreview?: { result?: { value?: unknown; error?: string }; refresh: () => void };
  onProperty: (definition: PropDefinition, value: unknown) => void;
  onDeleteEdge: (key: string) => void;
}) {
  const edges = graph.edges.filter(
    (edge) => edge.src.node === node.name || edge.dst.node === node.name,
  );
  const properties = new Map<string, PropDefinition>();
  for (const prop of node.props ?? []) properties.set(prop.name, prop);
  for (const prop of definitions) properties.set(prop.name, prop);
  if (node.type === 'graphInput' && !properties.has('value')) {
    const valueType = node.props?.find(({ name }) => name === 'valueType')?.value;
    properties.set('value', { name: 'value', type: typeof valueType === 'string' ? valueType : 'any' });
  }
  properties.delete(boundaryField(node) ?? '');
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
      {!!properties.size && (
        <div className='space-y-1.5'>
          {[...properties.values()].map((prop) => {
            const stored = node.props?.find((entry) => entry.name === prop.name);
            const document =
              ['graphql:request', 'graphql/request'].includes(node.type) && prop.name === 'document';
            return (
              <div
                key={prop.name}
                className={cn(
                  'grid min-h-8 items-center gap-x-3 gap-y-1',
                  !document && 'grid-cols-[6rem_minmax(0,1fr)]',
                )}
              >
                <span title={prop.name} className='truncate text-muted-foreground'>
                  {prop.name}
                </span>
                <Property
                  definition={prop}
                  value={stored ? stored.value : prop.default}
                  document={document}
                  onChange={(value) => onProperty(prop, value)}
                />
              </div>
            );
          })}
        </div>
      )}
      {!!edges.length && (
        <section aria-label='Connections'>
          <h3 className='mb-1 text-muted-foreground'>Connections</h3>
          <ul>
            {edges.map((edge) => {
              const key = edgeKey(edge);
              const label = `${edge.src.node}.${edge.src.port} → ${edge.dst.node}.${edge.dst.port}`;
              const incoming = edge.dst.node === node.name;
              const other = incoming ? edge.src : edge.dst;
              const peer = graph.nodes.find(({ name }) => name === other.node);
              const target = `${peer ? authoredName(peer) : other.node}.${other.port}`;
              return (
                <li key={key} className='flex h-7 items-center gap-1'>
                  <span title={label} className='min-w-0 flex-1 truncate'>
                    {incoming ? `${edge.dst.port} ← ${target}` : `${edge.src.port} → ${target}`}
                  </span>
                  <Button
                    size='icon-xs'
                    variant='ghost'
                    className='text-muted-foreground'
                    onClick={() => onDeleteEdge(key)}
                    aria-label={`Delete ${label}`}
                  >
                    <X aria-hidden='true' className='size-3.5' />
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {!properties.size && !edges.length && !outputPreview && (
        <p className='text-muted-foreground'>No settings</p>
      )}
    </div>
  );
}
