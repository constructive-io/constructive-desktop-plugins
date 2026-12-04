import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type {
  FunctionGraph, FunctionGraphCommit, FunctionGraphExecution, FunctionGraphObjectInput,
  FunctionGraphRef, FunctionGraphStore, PlatformFunctionDefinition, PlatformFunctionInvocation,
} from '@constructive-io/sdk/compute/orm/input-types';
import type { compute } from '@constructive-io/sdk';
import type { Graph, Port, PropDefinition } from '@fbp/types';

import { createComputeClient } from './graphql-adapter.ts';
import { readGraph } from './graph-model.ts';
import { durationMs } from './run-model.ts';

const storeSelect = { id: true, name: true, scopeId: true } as const;
const flowSelect = { id: true, name: true, storeId: true, context: true, definitionsCommitId: true } as const;
const commitSelect = { id: true, treeId: true, date: true, message: true, parentIds: true } as const;
const functionSelect = {
  id: true, name: true, category: true, taskIdentifier: true, description: true,
  runtime: true, inputs: true, outputs: true, props: true,
} as const;
const executionSelect = {
  id: true, startedAt: true, completedAt: true, status: true, errorMessage: true,
  outputNode: true, inputPayload: true, outputPayload: true,
} as const;
const invocationSelect = {
  id: true, graphExecutionId: true, parentInvocationId: true, taskIdentifier: true,
  status: true, durationMs: true, payload: true, result: true, error: true,
} as const;

export type Store = compute.InferSelectResult<FunctionGraphStore, typeof storeSelect>;
export type Flow = compute.InferSelectResult<FunctionGraph, typeof flowSelect>;
export type Commit = compute.InferSelectResult<FunctionGraphCommit, typeof commitSelect>;
export type Execution = compute.InferSelectResult<FunctionGraphExecution, typeof executionSelect>;
export type Invocation = compute.InferSelectResult<PlatformFunctionInvocation, typeof invocationSelect>;
type CatalogFunction = compute.InferSelectResult<PlatformFunctionDefinition, typeof functionSelect>;

type FunctionDefinitionView = Omit<CatalogFunction, 'runtime' | 'inputs' | 'outputs' | 'props'> & {
  runtime?: CatalogFunction['runtime'];
  inputs: Port[];
  outputs: Port[];
  props: PropDefinition[];
};

function toFunctionDefinition(row: CatalogFunction): FunctionDefinitionView {
  return {
    ...row,
    runtime: row.runtime ?? undefined,
    inputs: row.inputs as unknown as Port[],
    outputs: row.outputs as unknown as Port[],
    props: row.props as unknown as PropDefinition[],
  };
}

export type FunctionDefinition = ReturnType<typeof toFunctionDefinition>;
export type OpenFlow = { graph: Graph; canonical: boolean; commitId?: string };
export type Step = {
  status: string;
  durationMs: number | null;
  error: string | null;
  invocation?: Invocation;
  child?: Execution;
  children: Invocation[];
};

export function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('row-level security'))
    return "Your account can't change flows in this database. Ask an admin for access.";
  if (message.includes('unique constraint') || message.includes('already exists'))
    return 'This database already has a flow with that name. Rename this flow, then save again.';
  return message;
}

const RUN_PREFIX = 'desktop-run-';
const runTag = (id: string) => `Desktop execution source store: ${id}`;

function rows<T>(connection: { nodes?: (T | null)[] | null } | null | undefined): T[] {
  return connection?.nodes?.filter((row): row is T => row != null) ?? [];
}

function draftName(flow: Flow | undefined) {
  return flow ? `desktop-draft:${flow.id}` : 'desktop-draft';
}

export function createFlowsApi(host: PluginHost) {
  const db = createComputeClient(host);

  async function references(store: Store, flow: Flow | undefined) {
    const draft = draftName(flow);
    const data = await db.functionGraphRef.findMany({
      select: { id: true, name: true, commitId: true },
      where: { scopeId: { equalTo: store.scopeId }, storeId: { equalTo: store.id }, name: { in: [draft, 'main'] } },
    }).unwrap();
    const refs = rows(data.functionGraphRefs);
    return {
      draft: refs.find((ref) => ref.name === draft),
      main: refs.find((ref) => ref.name === 'main'),
    };
  }

  async function snapshot(store: Store, ref: Pick<FunctionGraphRef, 'commitId'>) {
    if (!ref.commitId) return null;
    const data = await db.functionGraphCommit.findMany({
      select: { treeId: true },
      where: { scopeId: { equalTo: store.scopeId }, id: { equalTo: ref.commitId } },
      first: 1,
    }).unwrap();
    const treeId = rows(data.functionGraphCommits)[0]?.treeId;
    if (!treeId) return null;
    return readSnapshot(store, treeId);
  }

  async function readSnapshot(store: Store, treeId: string) {
    const object = await db.functionGraphObject.findMany({
      select: { data: true },
      where: { scopeId: { equalTo: store.scopeId }, id: { equalTo: treeId } },
      first: 1,
    }).unwrap();
    return readGraph(rows(object.functionGraphObjects)[0]?.data);
  }

  async function writeSnapshot(scopeId: string, graph: Graph) {
    const data: FunctionGraphObjectInput = { id: crypto.randomUUID(), scopeId, data: { ...graph } };
    try {
      const object = await db.functionGraphObject.create({
        select: { id: true },
        data,
      }).unwrap();
      const treeId = object.createFunctionGraphObject?.functionGraphObject?.id;
      if (!treeId) throw new Error('The server did not store the flow snapshot.');
      return treeId;
    } catch (error) {
      const existing = await db.functionGraphObject.findMany({
        select: { id: true },
        where: {
          scopeId: { equalTo: scopeId }, data: { equalTo: { ...graph } },
          kids: { isNull: true }, ktree: { isNull: true },
        },
        first: 1,
      }).unwrap().catch((): null => null);
      const treeId = existing?.functionGraphObjects?.nodes[0]?.id;
      if (treeId) return treeId;
      throw error;
    }
  }

  async function importFlow(
    scopeId: string,
    name: string,
    graph: Graph,
    context = graph.context ?? 'function',
    definitionsCommitId?: string | null,
    description?: string,
  ) {
    const data = await db.mutation.importGraphJson({
      input: {
        scopeId,
        name,
        context,
        graphJson: { ...graph },
        ...(definitionsCommitId ? { definitionsCommitId } : {}),
        ...(description ? { description } : {}),
      },
    }, { select: { result: true } }).unwrap();
    if (!data.importGraphJson?.result) throw new Error('The server did not import this flow.');
    return data.importGraphJson.result;
  }

  return {
    async catalog(scopeId?: string) {
      const where = scopeId ? { scopeId: { equalTo: scopeId } } : undefined;
      const [stores, graphs, definitions] = await Promise.all([
        db.functionGraphStore.findMany({ select: storeSelect, where, orderBy: ['NAME_ASC'] }).unwrap(),
        db.functionGraph.findMany({ select: flowSelect, where, orderBy: ['NAME_ASC'] }).unwrap(),
        db.platformFunctionDefinition.findMany({ select: functionSelect, orderBy: ['NAME_ASC'] }).unwrap(),
      ]);
      const flows = rows(graphs.functionGraphs).filter((flow) => !flow.name.startsWith(RUN_PREFIX));
      const runStoreIds = new Set(
        rows(graphs.functionGraphs)
          .filter((flow) => flow.name.startsWith(RUN_PREFIX))
          .map((flow) => flow.storeId),
      );
      return {
        stores: rows(stores.functionGraphStores).filter((store) => !runStoreIds.has(store.id)),
        flows,
        functions: rows(definitions.platformFunctionDefinitions).map(toFunctionDefinition),
      };
    },

    async open(store: Store, flow: Flow | undefined): Promise<OpenFlow | null> {
      const { draft, main } = await references(store, flow);
      if (draft) {
        const graph = await snapshot(store, draft);
        if (!graph) throw new Error('The saved Desktop draft could not be read.');
        return { graph, canonical: false, commitId: draft.commitId ?? undefined };
      }
      if (main) {
        const graph = await snapshot(store, main);
        if (graph) return { graph, canonical: false, commitId: main.commitId ?? undefined };
      }
      if (!flow) return null;
      const data = await db.query.readFunctionGraph({ graphId: flow.id }).unwrap();
      const graph = readGraph(data.readFunctionGraph);
      if (!graph) throw new Error('The server did not return a readable flow graph.');
      return { graph, canonical: true };
    },

    async commits(store: Store, tip: string) {
      const commits = new Map<string, Commit>();
      let after: string | null = null;
      do {
        const data = await db.functionGraphCommit.findMany({
          select: commitSelect,
          where: { scopeId: { equalTo: store.scopeId }, storeId: { equalTo: store.id } },
          first: 100,
          after: after ?? undefined,
          orderBy: ['PRIMARY_KEY_ASC'],
        }).unwrap();
        for (const commit of rows(data.functionGraphCommits)) commits.set(commit.id, commit);
        const page = data.functionGraphCommits?.pageInfo;
        after = page?.hasNextPage ? page.endCursor : null;
      } while (after);
      const history: Commit[] = [];
      const visited = new Set<string>();
      let id: string | null = tip;
      while (id && !visited.has(id)) {
        visited.add(id);
        const commit = commits.get(id);
        if (!commit) break;
        history.push(commit);
        id = commit.parentIds?.[0] ?? null;
      }
      return history.reverse();
    },

    async commitSnapshot(store: Store, commit: Commit) {
      const graph = commit.treeId ? await readSnapshot(store, commit.treeId) : null;
      if (!graph) throw new Error('The saved flow snapshot could not be read.');
      return graph;
    },

    async save(store: Store, flow: Flow | undefined, graph: Graph, parentCommitId?: string) {
      const { scopeId, id: storeId } = store;
      const { draft, main } = await references(store, flow);
      const treeId = await writeSnapshot(scopeId, graph);
      const parent = parentCommitId ?? draft?.commitId ?? main?.commitId;
      const commit = await db.functionGraphCommit.create({
        select: { id: true },
        data: {
          scopeId,
          storeId,
          treeId,
          message: `Save from Desktop: ${graph.name}`,
          parentIds: parent ? [parent] : [],
        },
      }).unwrap();
      const id = commit.createFunctionGraphCommit?.functionGraphCommit?.id;
      if (!id) throw new Error('The server did not commit the flow snapshot.');
      if (draft) {
        const data = await db.functionGraphRef.update({
          select: { id: true }, where: { scopeId, id: draft.id }, data: { commitId: id },
        }).unwrap();
        if (!data.updateFunctionGraphRef?.functionGraphRef)
          throw new Error('The server did not update the draft.');
      } else {
        const data = await db.functionGraphRef.create({
          select: { id: true }, data: { scopeId, storeId, name: draftName(flow), commitId: id },
        }).unwrap();
        if (!data.createFunctionGraphRef?.functionGraphRef)
          throw new Error('The server did not publish the draft.');
      }
      return id;
    },

    async createStore(scopeId: string, name: string) {
      const result = await db.functionGraphStore.create({
        select: storeSelect, data: { scopeId, name },
      }).unwrap();
      const store = result.createFunctionGraphStore?.functionGraphStore;
      if (!store) throw new Error('The server did not create the flow store.');
      return store;
    },

    async renameStore(store: Store, name: string) {
      const result = await db.functionGraphStore.update({
        select: storeSelect, where: { id: store.id }, data: { name },
      }).unwrap();
      const renamed = result.updateFunctionGraphStore?.functionGraphStore;
      if (!renamed) throw new Error('The server did not rename the flow.');
      return renamed;
    },

    async deleteStore(store: Store) {
      const result = await db.functionGraphStore.delete({
        select: { id: true }, where: { id: store.id },
      }).unwrap();
      if (result.deleteFunctionGraphStore?.functionGraphStore?.id !== store.id) {
        throw new Error('The server did not delete the flow store.');
      }
    },

    async run(
      store: Pick<Store, 'scopeId'> & Partial<Pick<Store, 'id'>>,
      flow: Flow | undefined,
      opened: OpenFlow,
      inputs: Record<string, unknown>,
      output?: string,
    ) {
      const id =
        opened.canonical && flow
          ? flow.id
          : await importFlow(
              store.scopeId,
              `${RUN_PREFIX}${crypto.randomUUID()}`,
              opened.graph,
              flow?.context,
              flow?.definitionsCommitId,
              store.id ? runTag(store.id) : undefined,
            );
      const data = await db.mutation.startExecution({
        input: { graphId: id, inputPayload: inputs, ...(output ? { outputNode: output, outputPort: 'value' } : {}) },
      }, { select: { result: true } }).unwrap();
      if (!data.startExecution?.result) throw new Error('The server did not start this run.');
      return data.startExecution.result;
    },

    async execution(id: string) {
      const [current, childRuns, nodeStates, calls] = await Promise.all([
        db.functionGraphExecution.findMany({
          select: executionSelect, where: { id: { equalTo: id } }, first: 1,
        }).unwrap(),
        db.functionGraphExecution.findMany({
          select: { ...executionSelect, parentNodeName: true },
          where: { parentExecutionId: { equalTo: id } },
          orderBy: ['STARTED_AT_ASC'],
        }).unwrap(),
        db.functionGraphExecutionNodeState.findMany({
          select: { nodeName: true, status: true, waitingOn: true, startedAt: true, completedAt: true, errorMessage: true },
          where: { executionId: { equalTo: id } },
          orderBy: ['CREATED_AT_ASC'],
        }).unwrap(),
        db.platformFunctionInvocation.findMany({
          select: invocationSelect, where: { graphExecutionId: { equalTo: id } }, orderBy: ['CREATED_AT_ASC'],
        }).unwrap(),
      ]);
      const execution = rows(current.functionGraphExecutions)[0];
      if (!execution) throw new Error('The server did not return this run.');
      const children = rows(childRuns.functionGraphExecutions);
      const invocations = rows(calls.platformFunctionInvocations);
      const nested = children.length || invocations.length
        ? rows((await db.platformFunctionInvocation.findMany({
            select: invocationSelect,
            where: { or: [
              { graphExecutionId: { in: children.map(({ id }) => id) } },
              { parentInvocationId: { in: invocations.map(({ id }) => id) } },
            ] },
            orderBy: ['CREATED_AT_ASC'],
          }).unwrap()).platformFunctionInvocations)
        : [];
      const nodes = new Map<string, Step>();
      for (const node of rows(nodeStates.functionGraphExecutionNodeStates)) {
        nodes.set(node.nodeName, {
          status: node.status === 'running' && node.waitingOn ? 'waiting' : node.status,
          durationMs: durationMs(node.startedAt, node.completedAt),
          error: node.errorMessage,
          children: [],
        });
      }
      for (const invocation of invocations) {
        const name = invocation.payload?.node_name;
        if (typeof name !== 'string') continue;
        const step = nodes.get(name);
        nodes.set(name, {
          status: step?.status ?? invocation.status,
          durationMs: invocation.durationMs ?? step?.durationMs ?? null,
          error: invocation.error ?? step?.error ?? null,
          invocation,
          children: nested.filter(({ parentInvocationId }) => parentInvocationId === invocation.id),
        });
      }
      for (const child of children) {
        if (!child.parentNodeName) continue;
        nodes.set(child.parentNodeName, {
          status: child.status,
          durationMs: durationMs(child.startedAt, child.completedAt),
          error: child.errorMessage,
          child,
          children: nested.filter(({ graphExecutionId }) => graphExecutionId === child.id),
        });
      }
      return { ...execution, nodes };
    },

    async history(store: Store) {
      const data = await db.functionGraphExecution.findMany({
        select: executionSelect,
        where: {
          scopeId: { equalTo: store.scopeId },
          parentExecutionId: { isNull: true },
          graph: { or: [{ storeId: { equalTo: store.id } }, { description: { equalTo: runTag(store.id) } }] },
        },
        first: 50,
        orderBy: ['STARTED_AT_DESC'],
      }).unwrap();
      return rows(data.functionGraphExecutions);
    },
  };
}
