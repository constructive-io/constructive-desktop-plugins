import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP } from '@fbp/spec';
import {
  coreDefinitions,
  mathDefinitions,
  netDefinitions,
  uiDefinitions,
} from '@fbp/evaluator';
import { cn } from '@constructive-io/ui';
import { Button } from '@constructive-io/ui/button';
import { Popover, PopoverContent, popoverSurfaceClass, PopoverTrigger } from '@constructive-io/ui/popover';
import { SearchField } from '@constructive-io/ui/workspace-kit';
import { ChevronRight, Plus } from 'lucide-react';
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
    const boundary = [GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP].includes(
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

function NodeList({
  functions,
  onAdd,
  onAddAll,
  onDragging,
}: {
  functions: Map<string, FunctionDefinition>;
  onAdd: (type: string) => void;
  onAddAll: () => void;
  onDragging: (dragging: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const needle = query.trim().toLowerCase();
  const rank = ([type, fn]: [string, FunctionDefinition]) =>
    type.toLowerCase().startsWith(needle) ? 4
      : type.toLowerCase().includes(needle) ? 3
      : fuzzy(needle, type.toLowerCase()) ? 2
      : fuzzy(needle, (fn.description ?? '').toLowerCase()) ? 1 : 0;
  const entries = [...functions].filter((entry) => !needle || rank(entry) > 0);
  if (needle) entries.sort((a, b) => rank(b) - rank(a));
  const groups = new Map<string, [string, FunctionDefinition][]>();
  for (const entry of entries)
    groups.set(entry[1].category, [...(groups.get(entry[1].category) ?? []), entry]);
  const isOpen = (group: string) => !!needle || !collapsed.has(group);
  const matches = [...groups].flatMap(([group, items]) => (isOpen(group) ? items : []));
  const activeIndex = Math.min(active, matches.length - 1);

  return (
    <div data-node-list className='flex min-h-0 flex-1 flex-col'>
      <div className='p-1'>
        <SearchField
          label='Search nodes'
          className='h-10 border-0 bg-transparent shadow-none focus-within:ring-0 [&_input]:text-sm [&_svg]:size-4'
          placeholder='Search nodes…'
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (!matches.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next =
                (activeIndex + matches.length + (event.key === 'ArrowDown' ? 1 : -1)) %
                matches.length;
              setActive(next);
              event.currentTarget
                .closest('[data-node-list]')
                ?.querySelectorAll('[data-palette-node]')
                [next]?.scrollIntoView({ block: 'nearest' });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              onAdd(matches[activeIndex][0]);
            }
          }}
        />
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1 [scrollbar-width:none]'>
        {!matches.length && needle && (
          <p className='py-4 text-center text-xs text-muted-foreground'>No matching nodes</p>
        )}
        {[...groups].map(([group, items]) => (
          <section key={group} aria-label={group}>
            <button
              type='button'
              aria-expanded={isOpen(group)}
              disabled={!!needle}
              className='flex h-7 w-full cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default'
              onClick={() =>
                setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (!next.delete(group)) next.add(group);
                  return next;
                })
              }
            >
              {group}
              {!needle && (
                <ChevronRight
                  aria-hidden='true'
                  className={cn(
                    'size-3 transition-transform duration-250 ease-out motion-reduce:transition-none',
                    isOpen(group) && 'rotate-90',
                  )}
                />
              )}
            </button>
            <div
              className={cn(
                'grid transition-[grid-template-rows] duration-250 ease-out motion-reduce:transition-none',
                isOpen(group) ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
              )}
            >
              <div className='min-h-0 overflow-hidden' inert={!isOpen(group)}>
                {items.map(([type, fn]) => {
                  const current = matches[activeIndex]?.[0] === type;
                  return (
                    <button
                      key={type}
                      type='button'
                      draggable
                      title={fn.description ?? type}
                      aria-current={current}
                      data-palette-node={isOpen(group) || undefined}
                      className={cn(
                        'flex w-full cursor-pointer flex-col rounded-md px-2 py-1.5 text-left outline-none hover:bg-overlay-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
                        current && 'bg-overlay-hover',
                      )}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(NODE_MIME, type);
                        event.dataTransfer.effectAllowed = 'copy';
                        setTimeout(() => onDragging(true));
                      }}
                      onDragEnd={() => onDragging(false)}
                      onClick={() => onAdd(type)}
                    >
                      <span className='w-full truncate text-sm'>{type.replace(`${group}:`, '')}</span>
                      {fn.description && (
                        <span className='w-full truncate text-xs text-muted-foreground'>
                          {fn.description}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        ))}
      </div>
      {!needle && (
        <div className='border-t border-border p-1'>
          <Button size='xs' variant='ghost' className='w-full' onClick={onAddAll}>
            Add every platform node
          </Button>
        </div>
      )}
    </div>
  );
}

export function AddNode({
  open,
  functions,
  finalFocus,
  onOpenChange,
  onAdd,
  onAddAll,
}: {
  open: boolean;
  functions: Map<string, FunctionDefinition>;
  finalFocus: () => HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  onAdd: (type: string) => void;
  onAddAll: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button size='xs' variant='ghost'>
          <Plus aria-hidden='true' />
          Add
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side='top'
        align='start'
        sideOffset={10}
        aria-label='Add a node'
        finalFocus={finalFocus}
        className={cn(
          popoverSurfaceClass,
          'flex h-96 w-72 flex-col overflow-hidden rounded-xl p-0',
          // A drag needs its source to stay mounted, but the list covers the drop target.
          dragging && 'pointer-events-none opacity-0',
        )}
      >
        <NodeList
          functions={functions}
          onAdd={onAdd}
          onAddAll={onAddAll}
          onDragging={(next) => {
            setDragging(next);
            if (!next) onOpenChange(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
