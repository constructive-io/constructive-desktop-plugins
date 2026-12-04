import { Button } from '@constructive-io/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@constructive-io/ui/dropdown-menu';
import { Spinner } from '@constructive-io/ui/spinner';
import { TooltipIconButton } from '@constructive-io/ui/workspace-kit';
import { Check, ChevronDown, Ellipsis, Play, Save } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

import { Swap } from './floating';

export type SaveState = 'saved' | 'unsaved' | 'saving';

/** The controls at the right end of the header. Every one keeps its size in every state. */
export function FlowActions({
  save,
  edited = false,
  running = false,
  empty = false,
  local = false,
  options = false,
  saved = false,
  autoSave = false,
  onSave,
  onRun,
  onPreview,
  onRunOptions,
  onRename,
  onExport,
  onAutoSave,
  onVersions,
  onRuns,
  onShortcuts,
  onDelete,
}: {
  save: SaveState;
  edited?: boolean;
  running?: boolean;
  empty?: boolean;
  /** The flow has no database to run in, so Run evaluates it on this computer. */
  local?: boolean;
  /** The flow has inputs or outputs to choose for a run. */
  options?: boolean;
  saved?: boolean;
  autoSave?: boolean;
  onSave?: () => void;
  onRun?: () => void;
  onPreview?: () => void;
  onRunOptions?: () => void;
  onRename?: () => void;
  onExport?: () => void;
  onAutoSave?: () => void;
  onVersions?: () => void;
  onRuns?: () => void;
  onShortcuts?: () => void;
  onDelete?: () => void;
}) {
  return (
    <>
      <TooltipIconButton
        label={save === 'saved' ? 'Saved' : 'Save draft'}
        side='bottom'
        extendHitArea={false}
        className='relative'
        aria-disabled={save !== 'unsaved'}
        onClick={() => {
          if (save === 'unsaved') onSave?.();
        }}
      >
        <Swap id={save}>
          {save === 'saving' ? (
            <Spinner decorative className='size-4' />
          ) : save === 'saved' ? (
            <Check aria-hidden='true' className='size-4' />
          ) : (
            <Save aria-hidden='true' className='size-4' />
          )}
        </Swap>
        <AnimatePresence>
          {save === 'unsaved' && edited && (
            <motion.span
              aria-hidden='true'
              className='absolute top-0.5 right-0.5 size-2 rounded-full bg-primary ring-2 ring-background'
              initial={{ scale: 0 }}
              animate={{ scale: 1, transition: { duration: 0.5, ease: [0.34, 1.36, 0.64, 1] } }}
              exit={{ scale: 0, transition: { duration: 0.15 } }}
            />
          )}
        </AnimatePresence>
      </TooltipIconButton>

      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label='More actions'
          className='grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-popup-open:bg-overlay-hover data-popup-open:text-foreground'
        >
          <Ellipsis aria-hidden='true' className='size-4' />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' sideOffset={6} className='w-44 rounded-xl'>
          <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
          <DropdownMenuItem onClick={onExport}>Export JSON</DropdownMenuItem>
          <DropdownMenuSeparator />
          {saved && (
            <>
              <DropdownMenuCheckboxItem
                checked={autoSave}
                className='ps-2 pe-8 [&>span]:start-auto [&>span]:end-2'
                onCheckedChange={onAutoSave}
              >
                Autosave
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem onClick={onVersions}>Versions</DropdownMenuItem>
              <DropdownMenuItem onClick={onRuns}>Past runs</DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onClick={onShortcuts}>Keyboard shortcuts</DropdownMenuItem>
          {saved && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant='destructive' onClick={onDelete}>
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className='ml-1 flex'>
        <Button
          size='xs'
          className='w-20 rounded-r-none'
          focusableWhenDisabled
          disabled={empty || running}
          onClick={local ? onPreview : onRun}
        >
          <Swap id={running ? 'running' : 'idle'}>
            {running ? (
              <Spinner decorative className='size-3.5' />
            ) : (
              <Play aria-hidden='true' className='size-3.5 fill-current' />
            )}
          </Swap>
          {local ? 'Preview' : 'Run'}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size='icon-xs'
              aria-label='Run options'
              className='w-6 rounded-l-none border-l-primary-foreground/25'
              disabled={empty}
            >
              <ChevronDown aria-hidden='true' className='size-3.5' />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' sideOffset={6} className='w-44 rounded-xl'>
            <DropdownMenuItem disabled={running} onClick={onRun}>
              Run on server
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onPreview}>Preview locally</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!options} onClick={onRunOptions}>Inputs and output</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
