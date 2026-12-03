import {
  coreDefinitions,
  evaluate,
  graphInputDef,
  graphOutputDef,
  graphPropDef,
  mathDefinitions,
  netDefinitions,
  uiDefinitions,
  validateGraph,
  type NodeDefinitionWithImpl,
} from '@fbp/evaluator';
import type { Graph } from '@fbp/types';

import type { FunctionDefinition } from './flows-api.ts';

export function graphInputs(graph: Graph) {
  return Object.fromEntries(graph.nodes.flatMap((node) => {
    if (node.type !== 'graphInput') return [];
    const name = node.props?.find((prop) => prop.name === 'portName')?.value;
    const value = node.props?.find((prop) => prop.name === 'value')?.value;
    const fallback = node.props?.find((prop) => prop.name === 'default')?.value;
    const input = value === undefined ? fallback : value;
    return input === undefined ? [] : [[String(name || node.name), input]];
  }));
}

export function runInputs(graph: Graph, overrides: string) {
  const parsed: unknown = JSON.parse(overrides);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Enter run inputs as a JSON object.');
  return { ...graphInputs(graph), ...parsed };
}

export function outputTarget(graph: Graph, preferred?: string | null) {
  const outputs = graph.nodes.filter(({ type }) => type === 'graphOutput');
  return outputs.find(({ name }) => name === preferred)?.name ?? outputs[0]?.name;
}

const local = [
  ...mathDefinitions, ...coreDefinitions, ...uiDefinitions, ...netDefinitions,
  graphInputDef, graphOutputDef, graphPropDef,
];

export async function previewFlow(
  graph: Graph, functions: FunctionDefinition[], output: string | undefined,
  inputs: Record<string, unknown>,
): Promise<unknown> {
  if (!output) throw new Error('Add a graphOutput node to preview this flow.');
  const definitions = [...local];
  for (const fn of functions) {
    const type = fn.taskIdentifier ?? `${fn.category}:${fn.name}`;
    const match = /^([^:/]+)[:/](.+)$/.exec(type);
    const [, category, name] = match ?? ['', 'core', type];
    if (local.some((def) => def.context === 'js' && def.category === category && def.name === name))
      continue;
    const definition: NodeDefinitionWithImpl = {
      context: 'js', category, name, inputs: fn.inputs,
      outputs: fn.outputs.length ? fn.outputs : [{ name: 'result', type: 'json' }],
      props: fn.props,
      impl: (inputs) => ({ result: inputs.payload ?? inputs }),
    };
    definitions.push(definition);
  }
  function localGraph<T extends Graph>(current: T): T {
    return {
      ...current,
      context: 'js',
      nodes: current.nodes.map((node) => ({
        ...node,
        context: 'js',
        ...(node.nodes ? localGraph({ ...node, nodes: node.nodes, edges: node.edges ?? [] }) : {}),
      })),
    };
  }
  const graphForPreview = localGraph(graph);
  const errors = validateGraph(graphForPreview, { definitions });
  if (errors.length)
    throw new Error(`Graph is not ready to run:\n${errors.map(({ message }) => `• ${message}`).join('\n')}`);
  return evaluate(graphForPreview, { definitions, inputs, outputNode: output, outputPort: 'value' });
}

export function durationMs(start: string | null, end: string | null, now = Date.now()) {
  if (!start) return null;
  const duration = (end ? Date.parse(end) : now) - Date.parse(start);
  return Number.isFinite(duration) ? Math.max(0, duration) : null;
}
