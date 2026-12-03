import { Button } from '@constructive-io/ui/button';
import { Input } from '@constructive-io/ui/input';
import { Textarea } from '@constructive-io/ui/textarea';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import type { Graph, Node, PropDefinition } from '@fbp/types';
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
        <input
          type='checkbox'
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
      );
    case 'number':
      return (
        <Input
          type='number'
          step='any'
          value={text}
          onChange={(event) =>
            onChange(
              Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : null,
            )
          }
        />
      );
    case 'enum':
    case 'select': {
      const options = definition.options ?? [];
      return (
        <select
          className={nativeSelectClass}
          aria-label={definition.name}
          value={text}
          onChange={(event) => onChange(event.target.value)}
        >
          {!options.includes(text) && (
            <option value={text} disabled>
              {text || 'Choose a value'}
            </option>
          )}
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    }
    default:
      return document ? (
        <GraphqlDocument label={definition.name} value={text} onChange={onChange} />
      ) : (
        <Input value={text} onChange={(event) => onChange(event.target.value)} />
      );
  }
}

function NameEditor({ node, onRename }: { node: Node; onRename: (name: string) => void }) {
  const [name, setName] = useState(authoredName(node));
  const field = boundaryField(node);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onRename(name);
      }}
    >
      <label className='block'>
        {field === 'portName'
          ? 'Boundary port name'
          : field
            ? 'Boundary property name'
            : 'Node name'}
        <Input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <Button type='submit' size='sm' variant='outline'>
        Rename
      </Button>
    </form>
  );
}

export function FlowDetails({
  graph,
  node,
  definitions,
  outputPreview,
  disabled,
  onRename,
  onProperty,
  onDeleteNode,
  onDeleteEdge,
}: {
  graph: Graph;
  node: Node | undefined;
  definitions: PropDefinition[];
  outputPreview?: { result?: { value?: unknown; error?: string }; refresh: () => void };
  disabled: boolean;
  onRename: (name: string) => void;
  onProperty: (definition: PropDefinition, value: unknown) => void;
  onDeleteNode: () => void;
  onDeleteEdge: (key: string) => void;
}) {
  const edges = node
    ? graph.edges.filter((edge) => edge.src.node === node.name || edge.dst.node === node.name)
    : [];
  const properties = new Map<string, PropDefinition>();
  for (const prop of node?.props ?? []) properties.set(prop.name, prop);
  for (const prop of definitions) properties.set(prop.name, prop);
  if (node?.type === 'graphInput' && !properties.has('value')) {
    const valueType = node.props?.find(({ name }) => name === 'valueType')?.value;
    properties.set('value', { name: 'value', type: typeof valueType === 'string' ? valueType : 'any' });
  }
  if (node) properties.delete(boundaryField(node) ?? '');
  return (
    <aside className='max-h-44 overflow-auto border-t border-border p-3 text-xs @2xl:max-h-none @2xl:w-52 @2xl:shrink-0 @2xl:border-l @2xl:border-t-0'>
      {node ? (
        <fieldset disabled={disabled} className='min-w-0'>
          <NameEditor
            key={JSON.stringify([node.name, authoredName(node)])}
            node={node}
            onRename={onRename}
          />
          <p className='break-words text-muted-foreground'>{node.type}</p>
          <Button type='button' variant='outline' size='sm' onClick={onDeleteNode}>
            Delete node
          </Button>
          <h3 className='mt-3 font-medium'>Properties</h3>
          {outputPreview && (
            <section aria-label='Evaluated output' className='my-2 space-y-1'>
              <h4 className='font-medium'>Evaluated output</h4>
              <pre className='max-h-24 overflow-auto whitespace-pre-wrap'>
                {outputPreview.result
                  ? outputPreview.result.error ?? (JSON.stringify(outputPreview.result.value, null, 2) ?? 'No output')
                  : 'Not evaluated'}
              </pre>
              <Button type='button' size='sm' variant='outline' onClick={outputPreview.refresh}>
                Refresh output
              </Button>
            </section>
          )}
          {properties.size ? (
            <div className='mt-1 space-y-1'>
              {[...properties.values()].map((prop) => {
                const stored = node.props?.find((entry) => entry.name === prop.name);
                return (
                  <label key={prop.name} className='block'>
                    {prop.name}
                    <Property
                      definition={prop}
                      value={stored ? stored.value : prop.default}
                      document={
                        ['graphql:request', 'graphql/request'].includes(node.type) &&
                        prop.name === 'document'
                      }
                      onChange={(value) => onProperty(prop, value)}
                    />
                  </label>
                );
              })}
            </div>
          ) : (
            <p className='text-muted-foreground'>No properties</p>
          )}
          <h3 className='mt-3 font-medium'>Connections</h3>
          {edges.length ? (
            <ul className='mt-1 space-y-1'>
              {edges.map((edge) => {
                const key = edgeKey(edge);
                const label = `${edge.src.node}.${edge.src.port} → ${edge.dst.node}.${edge.dst.port}`;
                return (
                  <li key={key} className='flex items-center gap-1'>
                    <span className='min-w-0 flex-1 break-words'>{label}</span>
                    <Button
                      variant='ghost'
                      size='sm'
                      onClick={() => onDeleteEdge(key)}
                      aria-label={`Delete ${label}`}
                    >
                      Delete
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className='text-muted-foreground'>No connections</p>
          )}
        </fieldset>
      ) : (
        <p className='text-muted-foreground'>
          Select a node to see its properties and connections.
        </p>
      )}
    </aside>
  );
}
