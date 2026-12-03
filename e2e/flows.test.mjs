import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { before, after, test } from 'node:test';

const desktop = resolve(
  process.env.FLOWS_E2E_DESKTOP ?? '../constructive-desktop'
);
const cdp = process.env.FLOWS_E2E_CDP ?? 'http://127.0.0.1:9222';
const expected =
  process.env.FLOWS_E2E_COMPUTE ?? 'http://compute.localhost/graphql';
const name = `flows-e2e-${randomUUID()}`;
const created = new Set();
const options = { timeout: 20_000 };
const graph = {
  name,
  context: 'function',
  inputs: [{ name: 'original', type: 'string' }],
  nodes: [
    {
      name: 'source',
      type: 'graphInput',
      props: [{ name: 'portName', type: 'string', value: 'original' }],
    },
    {
      name: 'request',
      type: 'graphql:request',
      props: [
        { name: 'document', type: 'string', value: 'query { __typename }' },
        { name: 'flag', type: 'boolean', value: false },
        { name: 'count', type: 'number', value: 2 },
        { name: 'text', type: 'string', value: 'initial' },
      ],
    },
    {
      name: 'mode',
      type: 'test:mode',
      props: [{ name: 'mode', type: 'enum', value: 'a' }],
    },
    {
      name: 'setting',
      type: 'graphProp',
      props: [{ name: 'propName', type: 'string', value: 'option' }],
    },
  ],
  definitions: [
    {
      name: 'mode',
      category: 'test',
      context: 'function',
      props: [{ name: 'mode', type: 'enum', options: ['a', 'b'] }],
    },
  ],
  edges: [
    {
      src: { node: 'source', port: 'value' },
      dst: { node: 'request', port: 'document' },
    },
  ],
};

let browser, page, panel, scope;
const button = (name) => panel.getByRole('button', { name, exact: true });
const field = (name) => panel.getByLabel(name, { exact: true });
const node = (name) =>
  panel
    .locator('[data-canvas-node]')
    .getByRole('button', { name, exact: true });
const gql = (query, variables) =>
  page.evaluate(
    ([query, variables]) =>
      window.constructive.plugins.graphql('compute', query, variables),
    [query, variables]
  );
async function stores() {
  return (await gql('{ functionGraphStores { nodes { id name scopeId } } }'))
    .functionGraphStores.nodes;
}
async function findStore(storeName) {
  return (await stores()).find((store) => store.name === storeName);
}
async function snapshot(store) {
  const data = await gql(
    `query($store:UUID!) {
    functionGraphRefs(where:{storeId:{equalTo:$store}}) { nodes { commitId } }
  }`,
    { store: store.id }
  );
  const commit = data.functionGraphRefs.nodes[0].commitId;
  const result = await gql(
    `query($commit:UUID!) {
    functionGraphCommits(where:{id:{equalTo:$commit}}) { nodes { treeId } }
  }`,
    { commit }
  );
  const id = result.functionGraphCommits.nodes[0].treeId;
  return (
    await gql(
      `query($id:UUID!) {
    functionGraphObjects(where:{id:{equalTo:$id}}) { nodes { data } }
  }`,
      { id }
    )
  ).functionGraphObjects.nodes[0].data;
}
async function save(storeName = name) {
  created.add(storeName);
  await button('Save draft').click();
  await panel
    .getByText('Unsaved draft', { exact: true })
    .waitFor({ state: 'hidden' });
  const store = await findStore(storeName);
  assert.ok(store, `Expected saved store ${storeName}`);
  return snapshot(store);
}
async function importGraph(value = graph) {
  await field('Import flow file').setInputFiles({
    name: 'arbitrary.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await panel.getByText('Unsaved draft', { exact: true }).waitFor();
}
async function rename(label, value) {
  await field(label).fill(value);
  await button('Rename').click();
}
async function selectNode(name) {
  await node(name).click();
}

before(async () => {
  const desktopRequire = createRequire(resolve(desktop, 'package.json'));
  const linked = await realpath(
    resolve(
      desktop,
      'apps/desktop/node_modules/@constructive-desktop/plugin-flows'
    )
  );
  assert.equal(
    linked,
    await realpath(new URL('../packages/plugin-flows', import.meta.url)),
    'Link the working plugin into Desktop first'
  );
  const { chromium } = desktopRequire('playwright');
  browser = await chromium.connectOverCDP(cdp);
  page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((page) => /localhost|127\.0\.0\.1/.test(page.url()));
  assert.ok(page, 'Open the Desktop renderer before running E2E');
  page.setDefaultTimeout(7_000);
  const config = await page.evaluate(() =>
    window.constructive.account.getBackendConfig()
  );
  assert.equal(config.computeEndpoint, expected);
  assert.ok(
    ['localhost', '127.0.0.1'].includes(new URL(expected).hostname) ||
      new URL(expected).hostname.endsWith('.localhost'),
    'E2E only writes to a local Compute endpoint'
  );
  scope = process.env.FLOWS_E2E_SCOPE ?? (await stores())[0]?.scopeId;
  assert.ok(scope, 'Set FLOWS_E2E_SCOPE to a valid local Compute scope UUID');
  panel = page.getByRole('region', { name: 'Flows' });
  if (!(await panel.isVisible())) {
    await page.getByRole('button', { name: 'Open a tool' }).click();
    await page.getByText('Flows', { exact: true }).click();
  }
});

after(async () => {
  try {
    if (page && created.size) {
      for (const store of await stores()) {
        if (created.has(store.name)) {
          await gql(
            'mutation($id:UUID!){deleteFunctionGraphStore(input:{id:$id}){functionGraphStore{id}}}',
            { id: store.id }
          );
        }
      }
    }
  } finally {
    await browser?.close();
  }
});

test(
  'new blank flow is local until Save creates its store',
  options,
  async () => {
    await button('New flow').click();
    await field('Flow name').fill(name);
    assert.equal(await findStore(name), undefined);
    await panel.getByText('This flow has no nodes').waitFor();
    assert.deepEqual((await save()).nodes, []);
  }
);

test('explicitly create and delete an empty store', options, async () => {
  const storeName = `${name}-empty`;
  created.add(storeName);
  await button('Create store').click();
  if (await field('Compute scope UUID').isVisible())
    await field('Compute scope UUID').fill(scope);
  await field('Store name').fill(storeName);
  await button('Save store').click();
  await field('Store')
    .locator('option')
    .filter({ hasText: storeName })
    .waitFor({ state: 'attached' });
  const store = await findStore(storeName);
  assert.ok(store);
  await field('Store').selectOption(store.id);
  await button('Delete store').click();
  await button('Confirm delete store').click();
  const refusal = panel.getByText('You do not have permission to do that.', { exact: true });
  await field('Store')
    .locator('option')
    .filter({ hasText: storeName })
    .waitFor({ state: 'detached', timeout: 2_000 })
    .catch(async (error) => {
      if (!(await refusal.isVisible())) throw error;
      await button('Cancel').click();
      assert.fail('Compute rejected deleteFunctionGraphStore: You do not have permission to do that.');
    });
  await field('Store')
    .locator('option')
    .filter({ hasText: storeName })
    .waitFor({ state: 'detached' });
  assert.equal(await findStore(storeName), undefined);
});

test(
  'edit the flow name and persist it in the selected store',
  options,
  async () => {
    const store = await findStore(name);
    await field('Store').selectOption(store.id);
    await field('Flow name').fill('Renamed flow');
    assert.equal((await save()).name, 'Renamed flow');
  }
);

test(
  'import arbitrary graph JSON locally and surface invalid JSON without overwriting it',
  options,
  async () => {
    await importGraph();
    assert.equal(await field('Flow name').inputValue(), name);
    await node('request').waitFor();
    const savedBefore = await snapshot(await findStore(name));
    await field('Import flow file').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{'),
    });
    await panel.getByText(/Could not import flow/).waitFor();
    assert.equal(await field('Flow name').inputValue(), name);
    assert.deepEqual(await snapshot(await findStore(name)), savedBefore);
  }
);

test(
  'edit typed boolean, number, text and select properties and a GraphQL document',
  options,
  async () => {
    await importGraph({ ...graph, name: `${name}-properties` });
    await selectNode('request');
    await field('flag').check();
    await field('count').fill('3.5');
    await field('text').fill('edited');
    await field('document').fill('query {\n  __typename\n}');
    await selectNode('mode');
    await field('mode').selectOption('b');
    const saved = await save(`${name}-properties`);
    assert.deepEqual(
      Object.fromEntries(
        saved.nodes[1].props.map(({ name, value }) => [name, value])
      ),
      {
        flag: true,
        count: 3.5,
        text: 'edited',
        document: 'query {\n  __typename\n}',
      }
    );
    assert.equal(saved.nodes[2].props[0].value, 'b');
  }
);

test(
  'rename nodes and graph boundary ports/properties while retaining the wire',
  options,
  async () => {
    await importGraph({ ...graph, name: `${name}-rename` });
    await selectNode('request');
    await rename('Node name', 'fetch');
    await selectNode('original');
    await rename('Boundary port name', 'message');
    await selectNode('option');
    await rename('Boundary property name', 'parameter');
    const saved = await save(`${name}-rename`);
    assert.equal(saved.nodes[1].name, 'fetch');
    assert.deepEqual(saved.edges, [
      {
        src: { node: 'source', port: 'value' },
        dst: { node: 'fetch', port: 'document' },
      },
    ]);
    assert.equal(saved.inputs[0].name, 'message');
    assert.equal(saved.props[0].name, 'parameter');
  }
);

test(
  'Delete and Backspace remove selected nodes and attached wires',
  options,
  async () => {
    await importGraph({ ...graph, name: `${name}-delete` });
    await selectNode('request');
    await page.keyboard.press('Delete');
    await node('request').waitFor({ state: 'detached' });
    await selectNode('mode');
    await page.keyboard.press('Backspace');
    await node('mode').waitFor({ state: 'detached' });
    const saved = await save(`${name}-delete`);
    assert.deepEqual(
      saved.nodes.map((node) => node.name),
      ['source', 'setting']
    );
    assert.deepEqual(saved.edges, []);
  }
);

test('export the current unsaved workspace as JSON', options, async () => {
  await importGraph();
  await field('Flow name').fill('Exported flow');
  const folder = await mkdtemp(resolve(homedir(), '.flows-e2e-download-'));
  const session = await browser.newBrowserCDPSession();
  try {
    await session.send('Browser.setDownloadBehavior', {
      behavior: 'allowAndName', downloadPath: folder, eventsEnabled: true,
    });
    const started = new Promise((resolve) => session.once('Browser.downloadWillBegin', resolve));
    const completed = new Promise((resolve) => session.on('Browser.downloadProgress', (event) => {
      if (event.state !== 'inProgress') resolve(event.state);
    }));
    await button('Export JSON').click();
    const download = await started;
    assert.equal(await completed, 'completed');
    assert.equal(download.suggestedFilename, 'Exported flow.json');
    assert.deepEqual(JSON.parse(await readFile(resolve(folder, download.guid), 'utf8')), {
      ...graph, name: 'Exported flow',
    });
  } finally {
    await session.send('Browser.setDownloadBehavior', { behavior: 'default' });
    await session.detach();
    await rm(folder, { recursive: true, force: true });
  }
});

test('try an example without creating any server store', options, async () => {
  const before = (await stores()).map(({ id }) => id);
  await field('Examples').selectOption('hello-string');
  await button('Try example').click();
  await node('string1').waitFor();
  await panel.getByText('Unsaved draft', { exact: true }).waitFor();
  assert.deepEqual(
    (await stores()).map(({ id }) => id),
    before
  );
});

test(
  'refresh loads a store created after the list was opened',
  options,
  async () => {
    const storeName = `${name}-refresh`;
    created.add(storeName);
    await gql(
      `mutation($scope:UUID!,$name:String!){
    createFunctionGraphStore(input:{functionGraphStore:{scopeId:$scope,name:$name}}){functionGraphStore{id}}
  }`,
      { scope, name: storeName }
    );
    const option = field('Store')
      .locator('option')
      .filter({ hasText: storeName });
    assert.equal(await option.count(), 0);
    await button('Refresh flows').click();
    await option.waitFor({ state: 'attached' });
  }
);
