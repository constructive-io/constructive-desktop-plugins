import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type {
  DatabaseFunctionGraph, DatabaseFunctionGraphExecution, DatabaseGraphCommit, DatabaseGraphObjectInput,
  DatabaseGraphRef, DatabaseGraphStore, PlatformFunctionDefinition,
} from '@constructive-io/sdk/compute/orm/input-types';
import type { compute } from '@constructive-io/sdk';
import type { Graph, PortDef as Port, PropDef as PropDefinition } from '@fbp/spec';

import { createComputeClient } from './graphql-adapter.ts';
import { readGraph } from './graph-model.ts';
import { durationMs, RUN_FINISHED } from './run-model.ts';

const storeSelect = { id: true, name: true, databaseId: true } as const;
const flowSelect = { id: true, name: true, storeId: true, context: true, definitionsCommitId: true } as const;
const commitSelect = { id: true, treeId: true, date: true, message: true, parentIds: true } as const;
const functionSelect = {
  id: true, name: true, category: true, taskIdentifier: true, description: true,
  runtime: true, inputs: true, outputs: true, props: true, volatile: true,
} as const;
const executionSelect = {
  id: true, startedAt: true, completedAt: true, status: true, errorMessage: true,
  outputNode: true, inputPayload: true, outputPayload: true,
} as const;

const groupRunSelect = { ...executionSelect, parentNodeName: true, parentExecutionId: true } as const;

export type Store = compute.InferSelectResult<DatabaseGraphStore, typeof storeSelect>;
export type Flow = compute.InferSelectResult<DatabaseFunctionGraph, typeof flowSelect>;
export type Commit = compute.InferSelectResult<DatabaseGraphCommit, typeof commitSelect>;
export type Execution = compute.InferSelectResult<DatabaseFunctionGraphExecution, typeof executionSelect>;
type GroupRun = compute.InferSelectResult<DatabaseFunctionGraphExecution, typeof groupRunSelect>;
type CatalogFunction = compute.InferSelectResult<PlatformFunctionDefinition, typeof functionSelect>;

type FunctionDefinitionView = Omit<CatalogFunction, 'runtime' | 'inputs' | 'outputs' | 'props' | 'volatile'> & {
  runtime?: CatalogFunction['runtime'];
  /** It acts outside the flow, such as by sending an email. */
  volatile?: CatalogFunction['volatile'];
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
  input?: unknown;
  output?: unknown;
  /** What ran inside a group. */
  steps: Map<string, Step>;
};

export function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('row-level security'))
    return "Your account can't change flows in this database. Ask an admin for access.";
  if (message.includes('unique constraint') || message.includes('already exists'))
    return 'This database already has a flow with that name. Rename this flow, then save again.';
  if (message.includes('execution is quiescent'))
    return 'The flow stopped, because a step still waits for an input. Check the run inputs and the wires.';
  if (message.includes('permission denied for table')) return "The server doesn't allow this yet.";
  return message;
}

const RUN_PREFIX = 'desktop-run-';
/** Leaves out the copies that the panel and the server import for each run. */
const listed = { notStartsWith: RUN_PREFIX, notLike: `def\\_%\\_${'_'.repeat(64)}` };
const runTag = (id: string) => `Desktop execution source store: ${id}`;

function rows<T>(connection: { nodes?: (T | null)[] | null } | null | undefined): T[] {
  return connection?.nodes?.filter((row): row is T => row != null) ?? [];
}

function draftName(flow: Flow | undefined) {
  return flow ? `desktop-draft:${flow.id}` : 'desktop-draft';
}

export function createFlowsApi(host: Pick<PluginHost, 'graphql'>) {
  const db = createComputeClient(host);

  async function references(store: Store, flow: Flow | undefined) {
    const draft = draftName(flow);
    const data = await db.databaseGraphRef.findMany({
      select: { id: true, name: true, commitId: true },
      where: { databaseId: { equalTo: store.databaseId }, storeId: { equalTo: store.id }, name: { in: [draft, 'main'] } },
    }).unwrap();
    const refs = rows(data.databaseGraphRefs);
    return {
      draft: refs.find((ref) => ref.name === draft),
      main: refs.find((ref) => ref.name === 'main'),
    };
  }

  async function snapshot(store: Store, ref: Pick<DatabaseGraphRef, 'commitId'>) {
    if (!ref.commitId) return null;
    const data = await db.databaseGraphCommit.findMany({
      select: { treeId: true },
      where: { databaseId: { equalTo: store.databaseId }, id: { equalTo: ref.commitId } },
      first: 1,
    }).unwrap();
    const treeId = rows(data.databaseGraphCommits)[0]?.treeId;
    if (!treeId) return null;
    return readSnapshot(store, treeId);
  }

  async function readSnapshot(store: Store, treeId: string) {
    const object = await db.databaseGraphObject.findMany({
      select: { data: true },
      where: { databaseId: { equalTo: store.databaseId }, id: { equalTo: treeId } },
      first: 1,
    }).unwrap();
    return readGraph(rows(object.databaseGraphObjects)[0]?.data);
  }

  async function writeSnapshot(databaseId: string, graph: Graph) {
    const data: DatabaseGraphObjectInput = { id: crypto.randomUUID(), databaseId, data: { ...graph } };
    try {
      const object = await db.databaseGraphObject.create({
        select: { id: true },
        data,
      }).unwrap();
      const treeId = object.createDatabaseGraphObject?.databaseGraphObject?.id;
      if (!treeId) throw new Error('The server did not store the flow snapshot.');
      return treeId;
    } catch (error) {
      const existing = await db.databaseGraphObject.findMany({
        select: { id: true },
        where: {
          databaseId: { equalTo: databaseId }, data: { equalTo: { ...graph } },
          kids: { isNull: true }, ktree: { isNull: true },
        },
        first: 1,
      }).unwrap().catch((): null => null);
      const treeId = existing?.databaseGraphObjects?.nodes[0]?.id;
      if (treeId) return treeId;
      throw error;
    }
  }

  async function importFlow(
    databaseId: string,
    name: string,
    graph: Graph,
    context = graph.context ?? 'function',
    definitionsCommitId?: string | null,
    description?: string,
  ) {
    const data = await db.mutation.databaseImportGraphJson({
      input: {
        databaseId,
        name,
        context,
        graphJson: { ...graph },
        ...(definitionsCommitId ? { definitionsCommitId } : {}),
        ...(description ? { description } : {}),
      },
    }, { select: { result: true } }).unwrap();
    if (!data.databaseImportGraphJson?.result) throw new Error('The server did not import this flow.');
    return data.databaseImportGraphJson.result;
  }

  return {
    async catalog(databaseId?: string) {
      const where = { name: listed, ...(databaseId ? { databaseId: { equalTo: databaseId } } : {}) };
      const [stores, flows, definitions] = await Promise.all([
        db.databaseGraphStore.findMany({ select: storeSelect, where, orderBy: ['NAME_ASC'] }).unwrap(),
        db.databaseFunctionGraph.findMany({ select: flowSelect, where, orderBy: ['NAME_ASC'] }).unwrap(),
        db.platformFunctionDefinition.findMany({ select: functionSelect, orderBy: ['NAME_ASC'] }).unwrap(),
      ]);
      return {
        stores: rows(stores.databaseGraphStores),
        flows: rows(flows.databaseFunctionGraphs),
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
      const data = await db.query.databaseReadFunctionGraph({ graphId: flow.id }).unwrap();
      const graph = readGraph(data.databaseReadFunctionGraph);
      if (!graph) throw new Error('The server did not return a readable flow graph.');
      return { graph, canonical: true };
    },

    async commits(store: Store, tip: string) {
      const commits = new Map<string, Commit>();
      let after: string | null = null;
      do {
        const data = await db.databaseGraphCommit.findMany({
          select: commitSelect,
          where: { databaseId: { equalTo: store.databaseId }, storeId: { equalTo: store.id } },
          first: 100,
          after: after ?? undefined,
          orderBy: ['PRIMARY_KEY_ASC'],
        }).unwrap();
        for (const commit of rows(data.databaseGraphCommits)) commits.set(commit.id, commit);
        const page = data.databaseGraphCommits?.pageInfo;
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
      const { databaseId, id: storeId } = store;
      const { draft, main } = await references(store, flow);
      const treeId = await writeSnapshot(databaseId, graph);
      const parent = parentCommitId ?? draft?.commitId ?? main?.commitId;
      const commit = await db.databaseGraphCommit.create({
        select: { id: true },
        data: {
          databaseId,
          storeId,
          treeId,
          message: `Save from Desktop: ${graph.name}`,
          parentIds: parent ? [parent] : [],
        },
      }).unwrap();
      const id = commit.createDatabaseGraphCommit?.databaseGraphCommit?.id;
      if (!id) throw new Error('The server did not commit the flow snapshot.');
      if (draft) {
        const data = await db.databaseGraphRef.update({
          select: { id: true }, where: { databaseId, id: draft.id }, data: { commitId: id },
        }).unwrap();
        if (!data.updateDatabaseGraphRef?.databaseGraphRef)
          throw new Error('The server did not update the draft.');
      } else {
        const data = await db.databaseGraphRef.create({
          select: { id: true }, data: { databaseId, storeId, name: draftName(flow), commitId: id },
        }).unwrap();
        if (!data.createDatabaseGraphRef?.databaseGraphRef)
          throw new Error('The server did not publish the draft.');
      }
      return id;
    },

    async createStore(databaseId: string, name: string) {
      const result = await db.databaseGraphStore.create({
        select: storeSelect, data: { databaseId, name },
      }).unwrap();
      const store = result.createDatabaseGraphStore?.databaseGraphStore;
      if (!store) throw new Error('The server did not create the flow store.');
      return store;
    },

    async renameStore(store: Store, name: string) {
      const result = await db.databaseGraphStore.update({
        select: storeSelect, where: { id: store.id }, data: { name },
      }).unwrap();
      const renamed = result.updateDatabaseGraphStore?.databaseGraphStore;
      if (!renamed) throw new Error('The server did not rename the flow.');
      return renamed;
    },

    async deleteStore(store: Store) {
      const result = await db.databaseGraphStore.delete({
        select: { id: true }, where: { id: store.id },
      }).unwrap();
      if (result.deleteDatabaseGraphStore?.databaseGraphStore?.id !== store.id) {
        throw new Error('The server did not delete the flow store.');
      }
    },

    async run(
      store: Pick<Store, 'databaseId'> & Partial<Pick<Store, 'id'>>,
      flow: Flow | undefined,
      opened: OpenFlow,
      inputs: Record<string, unknown>,
      output?: string,
    ) {
      const id =
        opened.canonical && flow
          ? flow.id
          : await importFlow(
              store.databaseId,
              `${RUN_PREFIX}${crypto.randomUUID()}`,
              opened.graph,
              flow?.context,
              flow?.definitionsCommitId,
              store.id ? runTag(store.id) : undefined,
            );
      const data = await db.mutation.databaseStartExecution({
        input: { graphId: id, inputPayload: inputs, ...(output ? { outputNode: output, outputPort: 'value' } : {}) },
      }, { select: { result: true } }).unwrap();
      if (!data.databaseStartExecution?.result) throw new Error('The server did not start this run.');
      return data.databaseStartExecution.result;
    },

    async cancel(executionId: string) {
      await db.databaseFunctionGraphExecutionCancelRequest.create({
        select: { id: true }, data: { executionId },
      }).unwrap();
    },

    async execution(id: string) {
      /** A group runs as its own execution, and it can hold more groups. */
      async function groupRuns(parents: string[]): Promise<GroupRun[]> {
        const data = await db.databaseFunctionGraphExecution.findMany({
          select: groupRunSelect,
          where: { parentExecutionId: { in: parents } },
          orderBy: ['STARTED_AT_ASC'],
        }).unwrap();
        const runs = rows(data.databaseFunctionGraphExecutions);
        return runs.length ? [...runs, ...(await groupRuns(runs.map((run) => run.id)))] : [];
      }
      const [current, children] = await Promise.all([
        db.databaseFunctionGraphExecution.findMany({
          select: executionSelect, where: { id: { equalTo: id } }, first: 1,
        }).unwrap(),
        groupRuns([id]),
      ]);
      const execution = rows(current.databaseFunctionGraphExecutions)[0];
      if (!execution) throw new Error('The server did not return this run.');
      const states = rows((await db.databaseFunctionGraphExecutionNodeState.findMany({
        select: {
          executionId: true, nodeName: true, status: true, waitingOn: true,
          startedAt: true, completedAt: true, errorMessage: true, outputId: true,
        },
        where: { executionId: { in: [id, ...children.map((child) => child.id)] } },
        orderBy: ['CREATED_AT_ASC'],
      }).unwrap()).databaseFunctionGraphExecutionNodeStates);
      const outputIds = states.flatMap(({ outputId }) => (outputId ? [outputId] : []));
      const outputs = new Map(
        outputIds.length
          ? rows((await db.databaseFunctionGraphExecutionOutput.findMany({
              select: { id: true, data: true }, where: { id: { in: outputIds } },
            }).unwrap()).databaseFunctionGraphExecutionOutputs).map(({ id, data }) => [id, data])
          : [],
      );
      const ended = RUN_FINISHED.has(execution.status);
      const stepStatus = (status: string) => (ended && !RUN_FINISHED.has(status) ? 'unknown' : status);
      function stepsOf(executionId: string) {
        const steps = new Map(
          states.filter((state) => state.executionId === executionId).map((state): [string, Step] => [
            state.nodeName,
            {
              status: stepStatus(state.status === 'running' && state.waitingOn ? 'waiting' : state.status),
              durationMs: ended && !state.completedAt ? null : durationMs(state.startedAt, state.completedAt),
              error: state.errorMessage,
              output: outputs.get(state.outputId),
              steps: new Map(),
            },
          ]),
        );
        for (const child of children) {
          if (child.parentExecutionId !== executionId || !child.parentNodeName) continue;
          steps.set(child.parentNodeName, {
            status: stepStatus(child.status),
            durationMs: durationMs(child.startedAt, child.completedAt),
            error: child.errorMessage,
            input: child.inputPayload,
            output: child.outputPayload,
            steps: stepsOf(child.id),
          });
        }
        return steps;
      }
      return { ...execution, nodes: stepsOf(id) };
    },

    async history(store: Store) {
      const data = await db.databaseFunctionGraphExecution.findMany({
        select: executionSelect,
        where: {
          databaseId: { equalTo: store.databaseId },
          parentExecutionId: { isNull: true },
          graph: { or: [{ storeId: { equalTo: store.id } }, { description: { equalTo: runTag(store.id) } }] },
        },
        first: 50,
        orderBy: ['STARTED_AT_DESC'],
      }).unwrap();
      return rows(data.databaseFunctionGraphExecutions);
    },
  };
}
