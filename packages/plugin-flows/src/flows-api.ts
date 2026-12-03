import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type { Graph, Port, PropDefinition } from '@fbp/types';

import { readGraph } from './graph-model.ts';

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
  inputs: Port[];
  outputs: Port[];
  props: PropDefinition[];
};
type Connection<T> = { nodes: (T | null)[] } | null;
type Commit = { id: string; treeId: string | null };
type Ref = { id: string; commitId: string | null };
export type OpenFlow = { graph: Graph; canonical: boolean };
export type Execution = {
  status: string;
  errorMessage: string | null;
  outputPayload: unknown;
};
type NodeState = { nodeName: string; status: string };

const CATALOG = `query DesktopFlowsCatalog {
  functionGraphStores(orderBy: [NAME_ASC]) { nodes { id name scopeId } }
  functionGraphs(orderBy: [NAME_ASC]) { nodes { id name storeId context definitionsCommitId } }
  platformFunctionDefinitions(orderBy: [NAME_ASC]) {
    nodes { id name category taskIdentifier description inputs outputs props }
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
const OBJECT = `query DesktopFlowObject($scope: UUID!, $id: UUID!) {
  functionGraphObjects(where: { scopeId: { equalTo: $scope }, id: { equalTo: $id } }, first: 1) {
    nodes { data }
  }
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
const START = `mutation DesktopStartFlow($id: UUID!, $inputs: JSON!) {
  startExecution(input: { graphId: $id, inputPayload: $inputs }) { result }
}`;
const EXECUTION = `query DesktopFlowExecution($id: UUID!) {
  functionGraphExecutions(where: { id: { equalTo: $id } }, first: 1) {
    nodes { status errorMessage outputPayload }
  }
  functionGraphExecutionNodeStates(where: { executionId: { equalTo: $id } }) {
    nodes { nodeName status }
  }
}`;

const RUN_PREFIX = 'desktop-run-';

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
    const object = await request<{
      functionGraphObjects: Connection<{ data: unknown }>;
    }>(OBJECT, {
      scope: store.scopeId,
      id: treeId,
    });
    return readGraph(rows(object.functionGraphObjects)[0]?.data);
  }

  async function importFlow(
    scopeId: string,
    name: string,
    graph: Graph,
    context = graph.context ?? 'function',
    definitionsCommitId?: string | null,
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
      },
    });
    if (!data.importGraphJson?.result) throw new Error('The server did not import this flow.');
    return data.importGraphJson.result;
  }

  return {
    async catalog() {
      const data = await request<{
        functionGraphStores: Connection<Store>;
        functionGraphs: Connection<Flow>;
        platformFunctionDefinitions: Connection<FunctionDefinition>;
      }>(CATALOG);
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
        return { graph, canonical: false };
      }
      if (main) {
        const graph = await snapshot(store, main);
        if (graph) return { graph, canonical: false };
      }
      if (!flow) return null;
      const data = await request<{ readFunctionGraph: unknown }>(READ, {
        id: flow.id,
      });
      const graph = readGraph(data.readFunctionGraph);
      if (!graph) throw new Error('The server did not return a readable flow graph.');
      return { graph, canonical: true };
    },

    async save(store: Store, flow: Flow | undefined, graph: Graph) {
      const { scopeId, id: storeId } = store;
      const { draft, main } = await references(store, flow);
      const object = await request<{
        createFunctionGraphObject: {
          functionGraphObject: { id: string } | null;
        } | null;
      }>(CREATE_OBJECT, {
        object: { id: crypto.randomUUID(), scopeId, data: graph },
      });
      const treeId = object.createFunctionGraphObject?.functionGraphObject?.id;
      if (!treeId) throw new Error('The server did not store the flow snapshot.');
      const parent = draft?.commitId ?? main?.commitId;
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
      store: Pick<Store, 'scopeId'>,
      flow: Flow | undefined,
      opened: OpenFlow,
      inputs: Record<string, unknown>,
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
            );
      const data = await request<{
        startExecution: { result: string | null } | null;
      }>(START, {
        id,
        inputs,
      });
      if (!data.startExecution?.result) throw new Error('The server did not start this run.');
      return data.startExecution.result;
    },

    async execution(id: string) {
      const data = await request<{
        functionGraphExecutions: Connection<Execution>;
        functionGraphExecutionNodeStates: Connection<NodeState>;
      }>(EXECUTION, { id });
      const execution = rows(data.functionGraphExecutions)[0];
      if (!execution) throw new Error('The server did not return this run.');
      return {
        ...execution,
        nodes: new Map(
          rows(data.functionGraphExecutionNodeStates).map((node) => [node.nodeName, node.status]),
        ),
      };
    },
  };
}
