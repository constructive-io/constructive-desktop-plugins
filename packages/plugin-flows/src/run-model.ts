import {
  coreDefinitions,
  evaluate,
  mathDefinitions,
  netDefinitions,
  uiDefinitions,
  validateGraph,
  type NodeDefinitionWithImpl,
} from '@fbp/evaluator';
import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP, plainValue } from '@fbp/spec';
import type { Edge, Graph, Node } from '@fbp/spec';

import { graphAtPath, nodePorts, replaceAtPath } from './canvas-model.ts';
import type { FunctionDefinition, Step } from './flows-api.ts';
import { authoredName, boundaryField, declaredProps } from './graph-model.ts';

type Functions = ReadonlyMap<string, FunctionDefinition>;

export function graphInputs(graph: Graph) {
  return Object.fromEntries(graph.nodes.flatMap((node) => {
    if (node.type !== GRAPH_INPUT) return [];
    const name = node.props?.find((prop) => prop.name === 'portName')?.value;
    const value = plainValue(node.props?.find((prop) => prop.name === 'value')?.value);
    const fallback = plainValue(node.props?.find((prop) => prop.name === 'default')?.value);
    const input = value ?? fallback;
    return input == null ? [] : [[String(name || node.name), input]];
  }));
}

export function runInputs(graph: Graph, overrides: string) {
  const parsed: unknown = JSON.parse(overrides);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Enter run inputs as a JSON object.');
  return { ...graphInputs(graph), ...parsed };
}

export function outputTarget(graph: Graph, preferred?: string | null) {
  const outputs = graph.nodes.filter(({ type }) => type === GRAPH_OUTPUT);
  return outputs.find(({ name }) => name === preferred)?.name ?? outputs[0]?.name;
}

/** The inputs that only a wire can fill, and that have none. */
function openInputs(graph: Graph, node: Node, functions: Functions) {
  if (boundaryField(node)) return [];
  const fn = functions.get(node.type);
  const settings = declaredProps(graph, node, fn?.props);
  return nodePorts(graph, node, fn).inputs.filter(
    ({ name }) =>
      !settings.some((prop) => prop.name === name) &&
      !graph.edges.some(({ dst }) => dst.node === node.name && dst.port === name),
  );
}

/**
 * The engine fills inputs from wires only. This gives each value that was typed
 * into a node its own source and wire.
 */
export function wireValues<T extends Graph>(graph: T, functions: Functions): T {
  const nodes: Node[] = [];
  const edges: Edge[] = [...graph.edges];
  for (const node of graph.nodes) {
    nodes.push(
      node.nodes
        ? { ...node, ...wireValues({ ...node, nodes: node.nodes, edges: node.edges ?? [] }, functions) }
        : node,
    );
    for (const { name: port } of openInputs(graph, node, functions)) {
      const value = node.props?.find((prop) => prop.name === port)?.value;
      if (plainValue(value) == null) continue;
      const name = `${node.name} ${port}`;
      nodes.push({ name, type: GRAPH_PROP, props: [{ name: 'default', type: 'any', value }] });
      edges.push({ src: { node: name, port: 'value' }, dst: { node: node.name, port } });
    }
  }
  return { ...graph, nodes, edges };
}

export function missingInput(graph: Graph, functions: Functions): { node: string; port: string } | undefined {
  for (const node of graph.nodes) {
    const inside =
      node.nodes && missingInput({ ...node, nodes: node.nodes, edges: node.edges ?? [] }, functions);
    if (inside) return inside;
    const port = openInputs(graph, node, functions).find(
      ({ name, optional, multi }) =>
        !optional && !multi && plainValue(node.props?.find((prop) => prop.name === name)?.value) == null,
    );
    if (port) return { node: authoredName(node), port: port.name };
  }
}

function neededBy(graph: Graph, node: string) {
  const needed = new Set([node]);
  for (const name of needed)
    for (const { src, dst } of graph.edges) if (dst.node === name) needed.add(src.node);
  return needed;
}

/** A flow input without a value that `node` needs. The engine would wait for it and then fail the run. */
export function emptyFlowInput(graph: Graph, node: string, inputs: Record<string, unknown>): string | undefined {
  const needed = neededBy(graph, node);
  return graph.nodes
    .filter(({ name, type }) => type === GRAPH_INPUT && needed.has(name))
    .map(authoredName)
    .find((name) => inputs[name] === undefined);
}

/** One step and the steps it needs. A step in a group takes the groups around it along. */
export function stepGraph(root: Graph, path: string[], step: string, port: string): Graph {
  const [group, ...rest] = path;
  if (group !== undefined) {
    const inner = stepGraph(graphAtPath(root, [group]), rest, step, port);
    const result = inner.nodes.at(-1);
    return stepGraph(replaceAtPath(root, [group], inner), [], group, result.name);
  }
  const needed = neededBy(root, step);
  const result = `${step} result`;
  return {
    ...root,
    nodes: [
      ...root.nodes.filter(({ name }) => needed.has(name)),
      { name: result, type: GRAPH_OUTPUT, props: [{ name: 'portName', type: 'string', value: result }] },
    ],
    edges: [
      ...root.edges.filter(({ dst }) => needed.has(dst.node)),
      { src: { node: step, port }, dst: { node: result, port: 'value' } },
    ],
  };
}

const local = [...mathDefinitions, ...coreDefinitions, ...uiDefinitions, ...netDefinitions];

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
    const step = graph.nodes.find((node) => node.type === type);
    const definition: NodeDefinitionWithImpl = {
      context: 'js', category, name, inputs: fn.inputs,
      outputs: fn.outputs.length ? fn.outputs : [{ name: 'result', type: 'json' }],
      props: fn.props,
      impl: () => {
        throw new Error(`“${step ? authoredName(step) : fn.name}” only runs on the server. Choose Run on server to see its result.`);
      },
    };
    definitions.push(definition);
  }
  function localGraph<T extends Graph>(current: T): T {
    return {
      ...current,
      context: 'js',
      nodes: current.nodes.map((node) => {
        // The evaluator gives a graphProp no value of its own. A graphInput has the same role.
        if (node.type === GRAPH_PROP) {
          return {
            name: node.name, type: GRAPH_INPUT, context: 'js',
            props: [
              { name: 'portName', type: 'string', value: authoredName(node) },
              { name: 'default', type: 'any', value: node.props?.find(({ name }) => name === 'default')?.value },
            ],
          };
        }
        const field = boundaryField(node);
        return {
          ...node,
          context: 'js',
          ...(field ? { props: [{ name: field, type: 'string', value: authoredName(node) }, ...(node.props ?? [])] } : {}),
          ...(node.nodes ? localGraph({ ...node, nodes: node.nodes, edges: node.edges ?? [] }) : {}),
        };
      }),
    };
  }
  const graphForPreview = localGraph(graph);
  const errors = validateGraph(graphForPreview, { definitions });
  if (errors.length)
    throw new Error(`Graph is not ready to run:\n${errors.map(({ message }) => `• ${message}`).join('\n')}`);
  return evaluate(graphForPreview, { definitions, inputs, outputNode: output, outputPort: 'value' });
}

/** States that no longer change. The server stops updating a step when its run ends, so such a step is `unknown`. */
export const RUN_FINISHED = new Set(['completed', 'failed', 'timed_out', 'cancelled', 'unknown']);

/** What ran in the group at `path`, or in the flow itself. */
export function stepsAt(steps: Map<string, Step> | undefined, path: string[]): Map<string, Step> | undefined {
  return path.reduce((inside, name) => inside?.get(name)?.steps, steps);
}

/** Adds a run to the results so far. A step keeps its last result until it finishes again. */
export function mergeSteps(last: Map<string, Step> | undefined, next: Map<string, Step>) {
  const merged = new Map(last);
  for (const [name, step] of next) {
    const before = RUN_FINISHED.has(step.status) ? undefined : last?.get(name);
    merged.set(name, {
      ...step,
      input: step.input ?? before?.input,
      output: step.output ?? before?.output,
      steps: mergeSteps(last?.get(name)?.steps, step.steps),
    });
  }
  return merged;
}

export function durationMs(start: string | null, end: string | null, now = Date.now()) {
  if (!start) return null;
  const duration = (end ? Date.parse(end) : now) - Date.parse(start);
  return Number.isFinite(duration) ? Math.max(0, duration) : null;
}
