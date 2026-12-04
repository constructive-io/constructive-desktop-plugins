import { cn } from '@constructive-io/ui';
import { Button } from '@constructive-io/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@constructive-io/ui/command';
import { Popover, PopoverContent, popoverSurfaceClass, PopoverTrigger } from '@constructive-io/ui/popover';
import { exampleFlows } from '@fbp/examples';
import type { Graph } from '@fbp/types';
import { Check, ChevronDown, Plus, Upload } from 'lucide-react';
import { useState } from 'react';

import { Swap } from './floating';
import type { Flow, Store } from './flows-api';
import { kitchenSink } from './kitchen-sink';

const examples = [
  ...exampleFlows,
  {
    id: 'kitchen-sink',
    name: kitchenSink.name,
    description: 'An order report that uses each kind of step and input',
    graph: kitchenSink,
  },
];

export function FlowPicker({
  name,
  stores,
  flows,
  current,
  onOpenList,
  onPick,
  onDraft,
  onImport,
}: {
  name: string;
  stores: Store[];
  flows: Flow[];
  current: { storeId?: string; flowId?: string };
  onOpenList: () => void;
  onPick: (store: Store, flow?: Flow) => void;
  onDraft: (graph: Graph) => void;
  onImport: () => void;
}) {
  const [open, setOpen] = useState(false);
  // A store without published flows holds one draft, under the store's own name.
  const saved = stores.flatMap((store): { store: Store; flow?: Flow }[] => {
    const own = flows.filter((flow) => flow.storeId === store.id);
    return own.length ? own.map((flow) => ({ store, flow })) : [{ store }];
  });

  function close(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenList();
        setOpen(next);
      }}
    >
      <PopoverTrigger
        aria-label={`Flow: ${name}`}
        className='flex h-7 min-w-0 cursor-pointer items-center gap-1 rounded-md px-2 text-sm font-medium outline-none hover:bg-overlay-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 data-popup-open:bg-overlay-hover'
      >
        <Swap id={name} kind='text'>
          {name}
        </Swap>
        <ChevronDown
          aria-hidden='true'
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-250 ease-out motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </PopoverTrigger>
      <PopoverContent
        align='start'
        sideOffset={6}
        className={cn(popoverSurfaceClass, 'w-72 overflow-hidden rounded-xl p-0')}
      >
        <Command>
          <CommandInput placeholder='Search flows…' className='px-0.5 [&_input]:h-8' />
          <CommandList density='compact' className='max-h-84 [scrollbar-width:none]'>
            <CommandEmpty className='py-4 text-center text-xs text-muted-foreground'>
              No matching flows
            </CommandEmpty>
            {!!saved.length && (
              <CommandGroup heading='Your flows'>
                {saved.map(({ store, flow }) => {
                  const { id, name } = flow ?? store;
                  const active = store.id === current.storeId && flow?.id === current.flowId;
                  return (
                    <CommandItem
                      key={id}
                      value={`${name} ${id}`}
                      onSelect={() => close(() => onPick(store, flow))}
                      className='gap-2'
                    >
                      <span title={name} className='min-w-0 flex-1 truncate'>
                        {name}
                      </span>
                      <Check
                        aria-hidden='true'
                        className={cn('size-3.5 shrink-0 text-primary', !active && 'opacity-0')}
                      />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
            <CommandGroup heading='Examples'>
              {examples.map((example) => (
                <CommandItem
                  key={example.id}
                  value={`${example.name} ${example.id}`}
                  title={example.description}
                  onSelect={() => close(() => onDraft(structuredClone(example.graph)))}
                >
                  <span className='min-w-0 flex-1 truncate'>{example.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        <div className='flex gap-1 border-t border-border p-1'>
          <Button size='xs' variant='ghost' className='flex-1' onClick={() => close(() => onDraft({ name: '', context: 'function', nodes: [], edges: [] }))}>
            <Plus aria-hidden='true' />
            New flow
          </Button>
          <Button size='xs' variant='ghost' className='flex-1' onClick={() => close(onImport)}>
            <Upload aria-hidden='true' />
            Import
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
