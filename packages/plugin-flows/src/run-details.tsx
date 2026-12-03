import { Button } from '@constructive-io/ui/button';
import { useState } from 'react';

import type { createFlowsApi, Execution, Invocation, Step } from './flows-api';
import { durationMs } from './run-model';

export type FlowRun = Awaited<ReturnType<ReturnType<typeof createFlowsApi>['execution']>>;

function Payload({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <h4 className='font-medium'>{label}</h4>
      <pre className='max-h-28 overflow-auto whitespace-pre-wrap break-words'>
        {value == null ? '—' : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function InvocationDetails({ invocation }: { invocation: Invocation }) {
  return (
    <>
      <p>Task ID: {invocation.taskIdentifier}</p>
      <p>Invocation ID: {invocation.id}</p>
      <p>Status: {invocation.status}</p>
      <p>Duration: {invocation.durationMs == null ? '—' : `${invocation.durationMs} ms`}</p>
      <Payload label='Input payload' value={invocation.payload} />
      <Payload label='Result' value={invocation.result} />
      <p>Error: {invocation.error ?? '—'}</p>
    </>
  );
}

function StepDetails({ name, step }: { name: string; step: Step }) {
  return (
    <section aria-label={`Step details: ${name}`} className='space-y-1 border-t border-border pt-2'>
      <h3 className='font-medium'>{name}</h3>
      <p>Step status: {step.status}</p>
      <p>Step duration: {step.durationMs == null ? '—' : `${step.durationMs} ms`}</p>
      {step.error && <p className='text-destructive'>{step.error}</p>}
      {step.invocation ? <InvocationDetails invocation={step.invocation} /> : !step.child && <p>No invocation details recorded.</p>}
      {step.child && (
        <>
          <p>Child execution ID: {step.child.id}</p>
          <Payload label='Input payload' value={step.child.inputPayload} />
          <Payload label='Result' value={step.child.outputPayload} />
        </>
      )}
      {step.children.length > 0 && (
        <div>
          <h4 className='font-medium'>Child invocations</h4>
          {step.children.map((child) => (
            <details key={child.id}>
              <summary>{child.taskIdentifier} · {child.status}</summary>
              <InvocationDetails invocation={child} />
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

export function RunDetails({
  run, overlay, animate, onOverlay, onAnimate, onClear,
}: {
  run: FlowRun | null;
  overlay: boolean;
  animate: boolean;
  onOverlay: () => void;
  onAnimate: () => void;
  onClear: () => void;
}) {
  const [step, setStep] = useState<string>();
  const detail = step === undefined ? undefined : run?.nodes.get(step);
  return (
    <section aria-label='Run output' className='max-h-56 shrink-0 space-y-1 overflow-auto border-b border-border px-3 py-2 text-xs'>
      <p role='status'>Run: {run?.status ?? 'waiting for the server'}</p>
      <div className='flex flex-wrap gap-1'>
        <Button size='sm' variant='outline' aria-pressed={overlay} onClick={onOverlay}>Execution overlay</Button>
        <Button size='sm' variant='outline' aria-pressed={animate} disabled={!overlay} onClick={onAnimate}>Animate data flow</Button>
        <Button size='sm' variant='ghost' onClick={onClear}>Clear execution state</Button>
      </div>
      {run?.errorMessage && <p role='alert' className='text-destructive'>{run.errorMessage}</p>}
      {run?.outputPayload != null && <Payload label='Run result' value={run.outputPayload} />}
      {run && (
        <>
          <p>Execution ID: {run.id}</p>
          <div aria-label='Run steps' className='flex flex-wrap gap-1'>
            {[...run.nodes].map(([name, entry]) => (
              <Button key={name} size='sm' variant='outline' aria-pressed={step === name} onClick={() => setStep(name)}>
                {name} · {entry.status}
              </Button>
            ))}
          </div>
        </>
      )}
      {step && detail && <StepDetails name={step} step={detail} />}
    </section>
  );
}

export function RunHistory({
  history, loading, busy, onRefresh, onSelect, selected,
}: {
  history: Execution[];
  loading: boolean;
  busy: boolean;
  selected?: string;
  onRefresh: () => void;
  onSelect: (run: Execution) => void;
}) {
  return (
    <section aria-label='Execution history' className='max-h-44 shrink-0 overflow-auto border-b border-border px-3 py-2 text-xs'>
      <Button size='sm' variant='outline' disabled={loading} onClick={onRefresh}>Refresh execution history</Button>
      {loading ? <p role='status'>Loading executions…</p> : !history.length && <p>No executions for this store.</p>}
      <ul className='space-y-1'>
        {history.map((run) => {
          const duration = durationMs(run.startedAt, run.completedAt);
          return (
            <li key={run.id}>
              <Button
                size='sm' variant='ghost' disabled={busy} aria-pressed={selected === run.id}
                onClick={() => onSelect(run)} title={run.errorMessage ?? run.id}
              >
                {run.status} · {run.outputNode ?? 'All outputs'} · {new Date(run.startedAt).toLocaleString()}
                {duration != null && ` · ${duration} ms`}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
