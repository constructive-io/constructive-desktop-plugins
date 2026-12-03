import {
  coreDefinitions,
  mathDefinitions,
  netDefinitions,
  uiDefinitions,
} from '@fbp/evaluator';
import { Badge } from '@constructive-io/ui/badge';
import { Button } from '@constructive-io/ui/button';
import { Input } from '@constructive-io/ui/input';
import { useState } from 'react';

import type { FunctionDefinition } from './flows-api';

export const NODE_MIME = 'application/x-desktop-flow-node';

export function typeOf(fn: FunctionDefinition) {
  return fn.taskIdentifier ?? `${fn.category}:${fn.name}`;
}

export function paletteFunctions(platform: FunctionDefinition[]) {
  const entries = new Map<string, FunctionDefinition>();
  for (const definition of [
    ...coreDefinitions,
    ...mathDefinitions,
    ...netDefinitions,
    ...uiDefinitions,
  ]) {
    const boundary = ['graphInput', 'graphOutput', 'graphProp'].includes(
      definition.name,
    );
    const type = boundary
      ? definition.name
      : `${definition.category}:${definition.name}`;
    entries.set(type, {
      id: type,
      name: definition.name,
      category: boundary ? 'Boundaries' : definition.category,
      taskIdentifier: type,
      description: definition.description,
      inputs: definition.inputs ?? [],
      outputs: definition.outputs ?? [],
      props: definition.props ?? [],
    });
  }
  platform.forEach((fn) => entries.set(typeOf(fn), fn));
  return entries;
}

function fuzzy(query: string, text: string) {
  let start = 0;
  for (const char of query) {
    const next = text.indexOf(char, start);
    if (next === -1) return false;
    start = next + 1;
  }
  return true;
}

export function NodePalette({
  functions,
  quick,
  onAdd,
  onLoadAll,
  onClose,
}: {
  functions: Map<string, FunctionDefinition>;
  quick: boolean;
  onAdd: (type: string) => void;
  onLoadAll: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const groups = new Map<string, [string, FunctionDefinition][]>();
  const needle = query.trim().toLowerCase();
  const entries = [...functions];
  const rank = ([type, fn]: [string, FunctionDefinition]) =>
    type.toLowerCase().startsWith(needle) ? 4
      : type.toLowerCase().includes(needle) ? 3
      : fuzzy(needle, type.toLowerCase()) ? 2
      : fuzzy(needle, (fn.description ?? '').toLowerCase()) ? 1 : 0;
  if (quick && needle) entries.sort((a, b) => rank(b) - rank(a));
  for (const [type, fn] of entries) {
    const label =
      `${type} ${fn.category} ${fn.description ?? ''}`.toLowerCase();
    if (!(quick ? !needle || rank([type, fn]) > 0 : label.includes(needle))) continue;
    const items = groups.get(fn.category) ?? [];
    items.push([type, fn]);
    groups.set(fn.category, items);
  }
  const matches = [...groups.values()].flat();
  const activeIndex = Math.min(active, matches.length - 1);
  return (
    <section
      role={quick ? 'dialog' : 'region'}
      aria-label={quick ? 'Quick insert' : 'Node palette'}
      className='max-h-56 shrink-0 overflow-y-auto border-b border-border p-2 text-xs'
    >
      <div className='flex gap-2'>
        <Input
          aria-label='Search nodes'
          autoFocus={quick}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              onClose();
            }
            if (!matches.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next =
                (activeIndex +
                  matches.length +
                  (event.key === 'ArrowDown' ? 1 : -1)) %
                matches.length;
              setActive(next);
              event.currentTarget
                .closest('section')
                ?.querySelectorAll('[data-palette-node]')
                [next]?.scrollIntoView({ block: 'nearest' });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              onAdd(matches[activeIndex][0]);
            }
          }}
        />
        {!quick && (
          <Button size='sm' variant='outline' onClick={onLoadAll}>
            Load All
          </Button>
        )}
        <Button size='sm' variant='ghost' onClick={onClose}>
          Close palette
        </Button>
      </div>
      {!matches.length && <p>No matching nodes</p>}
      {[...groups].map(([group, items]) => {
        const expanded = quick || !!needle || !collapsed.has(group);
        return (
        <div key={group}>
          <h3 aria-label={group} className='py-1 font-semibold'>
            {quick || needle ? `${group} (${items.length})` : (
              <Button size='sm' variant='ghost' aria-expanded={expanded}
                onClick={() => setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })}>
                {group} ({items.length})
              </Button>
            )}
          </h3>
          {expanded && items.map(([type, fn]) => (
            <Button
              key={type}
              size='sm'
              variant={
                matches[activeIndex]?.[0] === type ? 'secondary' : 'ghost'
              }
              aria-current={matches[activeIndex]?.[0] === type}
              data-palette-node
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData(NODE_MIME, type);
                event.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => onAdd(type)}
              className='h-auto w-full justify-start whitespace-normal'
            >
              <span className='text-left'>
                <strong>{type}</strong>
                {fn.description && (
                  <span className='block text-muted-foreground'>
                    {fn.description}
                  </span>
                )}
              </span>
              <Badge variant='outline'>
                {group === 'Boundaries'
                  ? 'Boundary'
                  : fn.id === type
                    ? 'Local'
                    : 'Platform'}
              </Badge>
              {fn.runtime && <Badge variant='outline'>{fn.runtime}</Badge>}
            </Button>
          ))}
        </div>
        );
      })}
    </section>
  );
}
