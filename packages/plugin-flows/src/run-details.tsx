import { cn } from '@constructive-io/ui';
import { Spinner } from '@constructive-io/ui/spinner';
import { Switch } from '@constructive-io/ui/switch';
import type { Graph } from '@fbp/types';
import { Check, ChevronRight, Circle, X } from 'lucide-react';
import { useState } from 'react';

import { Swap } from './floating';
import type { createFlowsApi, Invocation, Step } from './flows-api';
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
      : ['failed', 'timed_out', 'cancelled'].includes(status) ? 'failed' : 'waiting';
  return (
    <Swap id={kind} className={cn('size-3.5 shrink-0', className)}>
      {kind === 'running' ? <Spinner decorative className='size-3.5 text-primary' />
        : kind === 'completed' ? <Check aria-hidden='true' className='size-3.5 text-success' strokeWidth={2.5} />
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

function InvocationDetails({ invocation }: { invocation: Invocation }) {
  return (
    <>
      <Payload label='Input' value={invocation.payload} />
      <Payload label='Result' value={invocation.result} />
      <Payload label='Error' value={invocation.error} />
    </>
  );
}

function StepDetails({ name, step }: { name: string; step: Step }) {
  return (
    <section aria-label={`Step details: ${name}`} className='space-y-2 py-1 pr-2 pl-7.5'>
      {step.invocation && <p className='text-muted-foreground'>{step.invocation.taskIdentifier}</p>}
      {step.invocation
        ? <InvocationDetails invocation={step.invocation} />
        : <Payload label='Error' value={step.error} />}
      {step.child && (
        <>
          <Payload label='Input' value={step.child.inputPayload} />
          <Payload label='Result' value={step.child.outputPayload} />
        </>
      )}
      {step.children.map((child) => (
        <details key={child.id}>
          <summary className='cursor-pointer'>{child.taskIdentifier}</summary>
          <div className='space-y-2 pt-1'>
            <InvocationDetails invocation={child} />
          </div>
        </details>
      ))}
      {!step.invocation && !step.child && !step.error && !step.children.length && (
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
        <p className='text-destructive [overflow-wrap:anywhere]'>{run.errorMessage}</p>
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
