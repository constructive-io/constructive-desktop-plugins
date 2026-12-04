import { cn } from '@constructive-io/ui';
import { Spinner } from '@constructive-io/ui/spinner';
import { Switch } from '@constructive-io/ui/switch';
import type { Graph } from '@fbp/types';
import { Check, ChevronRight, Circle, Square, X } from 'lucide-react';
import { useState } from 'react';

import { Swap } from './floating';
import { type createFlowsApi, errorMessage, type Step } from './flows-api';
import { authoredName } from './graph-model';

export type FlowRun = Awaited<ReturnType<ReturnType<typeof createFlowsApi>['execution']>>;

export function duration(ms: number | null | undefined) {
  if (ms == null) return '';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function RunIcon({ status, className }: { status: string; className?: string }) {
  const kind =
    status === 'running' ? 'running'
      : status === 'completed' ? 'completed'
      : status === 'cancelled' ? 'stopped'
      : ['failed', 'timed_out'].includes(status) ? 'failed' : 'waiting';
  return (
    <Swap id={kind} className={cn('size-3.5 shrink-0', className)}>
      {kind === 'running' ? <Spinner decorative className='size-3.5 text-primary' />
        : kind === 'completed' ? <Check aria-hidden='true' className='size-3.5 text-success' strokeWidth={2.5} />
        : kind === 'stopped' ? <Square aria-hidden='true' className='size-2.5 fill-current text-muted-foreground' />
        : kind === 'failed' ? <X aria-hidden='true' className='size-3.5 text-destructive' strokeWidth={2.5} />
        : <Circle aria-hidden='true' className='size-2 text-muted-foreground' />}
    </Swap>
  );
}

function Payload({ label, value }: { label: string; value: unknown }) {
  if (value == null) return null;
  return (
    <div>
      <h4 className='mb-1 text-muted-foreground'>{label}</h4>
      <pre className='max-h-32 overflow-auto rounded-md bg-muted px-2 py-1.5 whitespace-pre-wrap [overflow-wrap:anywhere]'>
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function StepPayloads({ step }: { step: Step }) {
  return (
    <>
      <Payload label='Error' value={step.error} />
      <Payload label='Input' value={step.input} />
      <Payload label='Result' value={step.output} />
    </>
  );
}

function StepDetails({ name, step }: { name: string; step: Step }) {
  return (
    <section aria-label={`Step details: ${name}`} className='space-y-2 py-1 pr-2 pl-7.5'>
      <StepPayloads step={step} />
      {[...step.steps].map(([name, child]) => (
        <details key={name}>
          <summary className='cursor-pointer'>{name}</summary>
          <div className='space-y-2 pt-1'>
            <StepPayloads step={child} />
          </div>
        </details>
      ))}
      {step.error == null && step.input == null && step.output == null && !step.steps.size && (
        <p className='text-muted-foreground'>No details</p>
      )}
    </section>
  );
}

export function RunDetails({
  run,
  graph,
  overlay,
  animate,
  onOverlay,
  onAnimate,
}: {
  run: FlowRun | null;
  graph: Graph;
  overlay: boolean;
  animate: boolean;
  onOverlay: (overlay: boolean) => void;
  onAnimate: (animate: boolean) => void;
}) {
  const [step, setStep] = useState<string>();
  return (
    <div className='space-y-3'>
      {run?.errorMessage && (
        <p className='text-destructive [overflow-wrap:anywhere]'>{errorMessage(run.errorMessage)}</p>
      )}
      <Payload label='Result' value={run?.outputPayload} />
      <div aria-label='Run steps' className='-mx-2'>
        {[...(run?.nodes ?? [])].map(([name, entry]) => {
          const open = step === name;
          const node = graph.nodes.find((node) => node.name === name);
          const label = node ? authoredName(node) : name;
          return (
            <div key={name}>
              <button
                type='button'
                className='flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-overlay-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset'
                aria-expanded={open}
                aria-label={`${label}, ${entry.status}`}
                onClick={() => setStep(open ? undefined : name)}
              >
                <RunIcon status={entry.status} />
                <span className='min-w-0 flex-1 truncate'>{label}</span>
                <span className='text-muted-foreground tabular-nums'>{entry.status !== 'running' && duration(entry.durationMs)}</span>
                <ChevronRight
                  aria-hidden='true'
                  className={cn(
                    'size-3 text-muted-foreground transition-transform duration-250 ease-out motion-reduce:transition-none',
                    open && 'rotate-90',
                  )}
                />
              </button>
              <div
                className={cn(
                  'grid transition-[grid-template-rows] duration-250 ease-out motion-reduce:transition-none',
                  open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                )}
                onTransitionEnd={(event) => {
                  if (open && event.target === event.currentTarget)
                    event.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                }}
              >
                <div className='min-h-0 overflow-hidden' inert={!open}>
                  <StepDetails name={label} step={entry} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className='text-muted-foreground'>
        <label className='flex h-8 items-center justify-between'>
          Show on the canvas
          <Switch checked={overlay} onCheckedChange={onOverlay} />
        </label>
        <label className='flex h-8 items-center justify-between'>
          Animate the wires
          <Switch checked={animate} onCheckedChange={onAnimate} />
        </label>
      </div>
    </div>
  );
}
