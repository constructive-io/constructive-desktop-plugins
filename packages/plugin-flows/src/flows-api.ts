import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type { Graph, Port, PropDefinition } from '@fbp/types';

import { readGraph } from './graph-model.ts';
import { durationMs } from './run-model.ts';

export type Store = { id: string; name: string; scopeId: string };
export type Flow = {
  id: string;
  name: string;
  storeId: string;
  context: string;
  definitionsCommitId: string | null;
};
export type FunctionDefinition = {
  id: string;
  name: string;
  category: string;
  taskIdentifier: string | null;
  description: string | null;
  runtime?: string;
  inputs: Port[];
  outputs: Port[];
  props: PropDefinition[];
};
type Connection<T> = { nodes: (T | null)[] } | null;
export type Commit = {
  id: string;
  treeId: string | null;
  date: string;
  message: string | null;
  parentIds: (string | null)[] | null;
};
type Ref = { id: string; commitId: string | null };
export type OpenFlow = { graph: Graph; canonical: boolean; commitId?: string };
export type Execution = {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: string;
  errorMessage: string | null;
  outputNode: string | null;
  inputPayload: unknown;
  outputPayload: unknown;
};
type NodeState = Pick<Execution, 'status' | 'errorMessage'> & {
  nodeName: string;
  waitingOn: string | null;
  startedAt: string | null;
  completedAt: string | null;
};
export type Invocation = {
  id: string;
  graphExecutionId: string | null;
  parentInvocationId: string | null;
  taskIdentifier: string;
  status: string;
  durationMs: number | null;
  payload: unknown;
  result: unknown;
  error: string | null;
};
export type Step = {
  status: string;
  durationMs: number | null;
  error: string | null;
  invocation?: Invocation;
  child?: Execution;
  children: Invocation[];
};

const CATALOG = `query DesktopFlowsCatalog($scope: UUIDFilter) {
  functionGraphStores(orderBy: [NAME_ASC], where: { scopeId: $scope }) { nodes { id name scopeId } }
  functionGraphs(orderBy: [NAME_ASC], where: { scopeId: $scope }) { nodes { id name storeId context definitionsCommitId } }
  platformFunctionDefinitions(orderBy: [NAME_ASC]) {
    nodes { id name category taskIdentifier description runtime inputs outputs props }
  }
}`;
const REFERENCES = `query DesktopFlowReferences($scope: UUID!, $store: UUID!, $names: [String!]!) {
  functionGraphRefs(where: {
    scopeId: { equalTo: $scope }, storeId: { equalTo: $store }, name: { in: $names }
  }) { nodes { id name commitId } }
}`;
const COMMIT = `query DesktopFlowCommit($scope: UUID!, $id: UUID!) {
  functionGraphCommits(where: { scopeId: { equalTo: $scope }, id: { equalTo: $id } }, first: 1) {
    nodes { id treeId }
  }
}`;
const COMMITS = `query DesktopFlowCommits($scope: UUID!, $store: UUID!, $after: Cursor) {
  functionGraphCommits(where: { scopeId: { equalTo: $scope }, storeId: { equalTo: $store } },
    first: 100, after: $after, orderBy: [PRIMARY_KEY_ASC]) {
    nodes { id treeId date message parentIds }
    pageInfo { hasNextPage endCursor }
  }
}`;
const OBJECT = `query DesktopFlowObject($scope: UUID!, $id: UUID!) {
  functionGraphObjects(where: { scopeId: { equalTo: $scope }, id: { equalTo: $id } }, first: 1) {
    nodes { data }
  }
}`;
const EXISTING_OBJECT = `query DesktopExistingFlowObject($scope: UUID!, $data: JSON!) {
  functionGraphObjects(where: {
    scopeId: { equalTo: $scope }, data: { equalTo: $data },
    kids: { isNull: true }, ktree: { isNull: true }
  }, first: 1) { nodes { id } }
}`;
const READ = `query DesktopReadFlow($id: UUID!) { readFunctionGraph(graphId: $id) }`;
const CREATE_STORE = `mutation DesktopCreateFlowStore($scope: UUID!, $name: String!) {
  createFunctionGraphStore(input: { functionGraphStore: { scopeId: $scope, name: $name } }) {
    functionGraphStore { id name scopeId }
  }
}`;
const DELETE_STORE = `mutation DesktopDeleteFlowStore($id: UUID!) {
  deleteFunctionGraphStore(input: { id: $id }) { functionGraphStore { id } }
}`;
const CREATE_OBJECT = `mutation DesktopCreateFlowObject($object: FunctionGraphObjectInput!) {
  createFunctionGraphObject(input: { functionGraphObject: $object }) { functionGraphObject { id } }
}`;
const CREATE_COMMIT = `mutation DesktopCreateFlowCommit($commit: FunctionGraphCommitInput!) {
  createFunctionGraphCommit(input: { functionGraphCommit: $commit }) { functionGraphCommit { id } }
}`;
const CREATE_REF = `mutation DesktopCreateFlowRef($ref: FunctionGraphRefInput!) {
  createFunctionGraphRef(input: { functionGraphRef: $ref }) { functionGraphRef { id } }
}`;
const UPDATE_REF = `mutation DesktopUpdateFlowRef($scope: UUID!, $id: UUID!, $commit: UUID!) {
  updateFunctionGraphRef(input: {
    scopeId: $scope, id: $id, functionGraphRefPatch: { commitId: $commit }
  }) { functionGraphRef { id } }
}`;
const IMPORT = `mutation DesktopImportFlow($input: ImportGraphJsonInput!) {
  importGraphJson(input: $input) { result }
}`;
const START = `mutation DesktopStartFlow($id: UUID!, $inputs: JSON!, $output: String, $port: String) {
  startExecution(input: { graphId: $id, inputPayload: $inputs, outputNode: $output, outputPort: $port }) { result }
}`;
const EXECUTION_FIELDS = 'id startedAt completedAt status errorMessage outputNode inputPayload outputPayload';
const INVOCATION_FIELDS = 'id graphExecutionId parentInvocationId taskIdentifier status durationMs payload result error';
const EXECUTION = `query DesktopFlowExecution($id: UUID!) {
  functionGraphExecutions(where: { id: { equalTo: $id } }, first: 1) {
    nodes { ${EXECUTION_FIELDS} }
  }
  children: functionGraphExecutions(where: { parentExecutionId: { equalTo: $id } }, orderBy: [STARTED_AT_ASC]) {
    nodes { ${EXECUTION_FIELDS} parentNodeName }
  }
  functionGraphExecutionNodeStates(where: { executionId: { equalTo: $id } }, orderBy: [CREATED_AT_ASC]) {
    nodes { nodeName status waitingOn startedAt completedAt errorMessage }
  }
  platformFunctionInvocations(where: { graphExecutionId: { equalTo: $id } }, orderBy: [CREATED_AT_ASC]) {
    nodes { ${INVOCATION_FIELDS} }
  }
}`;
const CHILD_INVOCATIONS = `query DesktopFlowChildInvocations($executions: [UUID!]!, $parents: [UUID!]!) {
  platformFunctionInvocations(where: { or: [
    { graphExecutionId: { in: $executions } }, { parentInvocationId: { in: $parents } }
  ] }, orderBy: [CREATED_AT_ASC]) {
    nodes { ${INVOCATION_FIELDS} }
  }
}`;
const EXECUTION_HISTORY = `query DesktopFlowExecutionHistory($scope: UUID!, $store: UUID!, $tag: String!) {
  functionGraphExecutions(first: 50, orderBy: [STARTED_AT_DESC], where: {
    scopeId: { equalTo: $scope }, parentExecutionId: { isNull: true },
    graph: { or: [{ storeId: { equalTo: $store } }, { description: { equalTo: $tag } }] }
  }) {
    nodes { ${EXECUTION_FIELDS} }
  }
}`;

const RUN_PREFIX = 'desktop-run-';
const runTag = (id: string) => `Desktop execution source store: ${id}`;

function rows<T>(connection: Connection<T>): T[] {
  return connection?.nodes.filter((row): row is T => row != null) ?? [];
}

function draftName(flow: Flow | undefined) {
  return flow ? `desktop-draft:${flow.id}` : 'desktop-draft';
}

export function createFlowsApi(host: PluginHost) {
  function request<T>(document: string, variables?: Record<string, unknown>) {
    return host.graphql<T>('compute', document, variables);
  }

  async function references(store: Store, flow: Flow | undefined) {
    const draft = draftName(flow);
    const data = await request<{
      functionGraphRefs: Connection<Ref & { name: string }>;
    }>(REFERENCES, {
      scope: store.scopeId,
      store: store.id,
      names: [draft, 'main'],
    });
    const refs = rows(data.functionGraphRefs);
    return {
      draft: refs.find((ref) => ref.name === draft),
      main: refs.find((ref) => ref.name === 'main'),
    };
  }

  async function snapshot(store: Store, ref: Ref) {
    if (!ref.commitId) return null;
    const data = await request<{ functionGraphCommits: Connection<Commit> }>(COMMIT, {
      scope: store.scopeId,
      id: ref.commitId,
    });
    const treeId = rows(data.functionGraphCommits)[0]?.treeId;
    if (!treeId) return null;
    return readSnapshot(store, treeId);
  }

  async function readSnapshot(store: Store, treeId: string) {
    const object = await request<{
      functionGraphObjects: Connection<{ data: unknown }>;
    }>(OBJECT, {
      scope: store.scopeId,
      id: treeId,
    });
    return readGraph(rows(object.functionGraphObjects)[0]?.data);
  }

  async function writeSnapshot(scopeId: string, graph: Graph) {
    try {
      const object = await request<{
        createFunctionGraphObject: { functionGraphObject: { id: string } | null } | null;
      }>(CREATE_OBJECT, {
        object: { id: crypto.randomUUID(), scopeId, data: graph },
      });
      const treeId = object.createFunctionGraphObject?.functionGraphObject?.id;
      if (!treeId) throw new Error('The server did not store the flow snapshot.');
      return treeId;
    } catch (error) {
      const existing = await request<{ functionGraphObjects: Connection<{ id: string }> }>(
        EXISTING_OBJECT, { scope: scopeId, data: graph },
      ).catch((): null => null);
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
    const data = await request<{
      importGraphJson: { result: string | null } | null;
    }>(IMPORT, {
      input: {
        scopeId,
        name,
        context,
        graphJson: graph,
        ...(definitionsCommitId ? { definitionsCommitId } : {}),
        ...(description ? { description } : {}),
      },
    });
    if (!data.importGraphJson?.result) throw new Error('The server did not import this flow.');
    return data.importGraphJson.result;
  }

  return {
    async catalog(scopeId?: string) {
      const data = await request<{
        functionGraphStores: Connection<Store>;
        functionGraphs: Connection<Flow>;
        platformFunctionDefinitions: Connection<FunctionDefinition>;
      }>(CATALOG, scopeId ? { scope: { equalTo: scopeId } } : {});
      const flows = rows(data.functionGraphs).filter((flow) => !flow.name.startsWith(RUN_PREFIX));
      const runStoreIds = new Set(
        rows(data.functionGraphs)
          .filter((flow) => flow.name.startsWith(RUN_PREFIX))
          .map((flow) => flow.storeId),
      );
      return {
        stores: rows(data.functionGraphStores).filter((store) => !runStoreIds.has(store.id)),
        flows,
        functions: rows(data.platformFunctionDefinitions),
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
      const data = await request<{ readFunctionGraph: unknown }>(READ, {
        id: flow.id,
      });
      const graph = readGraph(data.readFunctionGraph);
      if (!graph) throw new Error('The server did not return a readable flow graph.');
      return { graph, canonical: true };
    },

    async commits(store: Store, tip: string) {
      const commits = new Map<string, Commit>();
      let after: string | null = null;
      do {
        const data: {
          functionGraphCommits: (NonNullable<Connection<Commit>> & {
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
          }) | null;
        } = await request(COMMITS, { scope: store.scopeId, store: store.id, after });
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
      const commit = await request<{
        createFunctionGraphCommit: {
          functionGraphCommit: { id: string } | null;
        } | null;
      }>(CREATE_COMMIT, {
        commit: {
          scopeId,
          storeId,
          treeId,
          message: `Save from Desktop: ${graph.name}`,
          parentIds: parent ? [parent] : [],
        },
      });
      const id = commit.createFunctionGraphCommit?.functionGraphCommit?.id;
      if (!id) throw new Error('The server did not commit the flow snapshot.');
      if (draft) {
        const data = await request<{
          updateFunctionGraphRef: { functionGraphRef: Ref | null } | null;
        }>(UPDATE_REF, { scope: scopeId, id: draft.id, commit: id });
        if (!data.updateFunctionGraphRef?.functionGraphRef)
          throw new Error('The server did not update the draft.');
      } else {
        const data = await request<{
          createFunctionGraphRef: { functionGraphRef: Ref | null } | null;
        }>(CREATE_REF, {
          ref: { scopeId, storeId, name: draftName(flow), commitId: id },
        });
        if (!data.createFunctionGraphRef?.functionGraphRef)
          throw new Error('The server did not publish the draft.');
      }
      return id;
    },

    async createStore(scopeId: string, name: string) {
      const result = await request<{
        createFunctionGraphStore: { functionGraphStore: Store | null } | null;
      }>(CREATE_STORE, { scope: scopeId, name });
      const store = result.createFunctionGraphStore?.functionGraphStore;
      if (!store) throw new Error('The server did not create the flow store.');
      return store;
    },

    async deleteStore(store: Store) {
      const result = await request<{
        deleteFunctionGraphStore: {
          functionGraphStore: { id: string } | null;
        } | null;
      }>(DELETE_STORE, { id: store.id });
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
      const data = await request<{
        startExecution: { result: string | null } | null;
      }>(START, {
        id,
        inputs,
        ...(output ? { output, port: 'value' } : {}),
      });
      if (!data.startExecution?.result) throw new Error('The server did not start this run.');
      return data.startExecution.result;
    },

    async execution(id: string) {
      const data = await request<{
        functionGraphExecutions: Connection<Execution>;
        functionGraphExecutionNodeStates: Connection<NodeState>;
        platformFunctionInvocations: Connection<Invocation>;
        children: Connection<Execution & { parentNodeName: string | null }>;
      }>(EXECUTION, { id });
      const execution = rows(data.functionGraphExecutions)[0];
      if (!execution) throw new Error('The server did not return this run.');
      const children = rows(data.children);
      const invocations = rows(data.platformFunctionInvocations);
      const nested = children.length || invocations.length
        ? rows((await request<{ platformFunctionInvocations: Connection<Invocation> }>(
            CHILD_INVOCATIONS, { executions: children.map(({ id }) => id), parents: invocations.map(({ id }) => id) },
          )).platformFunctionInvocations)
        : [];
      const nodes = new Map<string, Step>();
      for (const node of rows(data.functionGraphExecutionNodeStates)) {
        nodes.set(node.nodeName, {
          status: node.status === 'running' && node.waitingOn ? 'waiting' : node.status,
          durationMs: durationMs(node.startedAt, node.completedAt),
          error: node.errorMessage,
          children: [],
        });
      }
      for (const invocation of invocations) {
        const name = (invocation.payload as { node_name?: unknown } | null)?.node_name;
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
      const data = await request<{ functionGraphExecutions: Connection<Execution> }>(
        EXECUTION_HISTORY, { scope: store.scopeId, store: store.id, tag: runTag(store.id) },
      );
      return rows(data.functionGraphExecutions);
    },
  };
}
