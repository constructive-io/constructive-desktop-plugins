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
const subnetName = `debugSubnet${name.replaceAll('-', '')}`;
const created = new Set();
const runSources = new Set();
const options = { timeout: 20_000 };
const deleteDenied = 'permission denied for table database_graph_store';
/** Two databases that the signed-in account can change. */
const [database, otherDatabase] = (process.env.FLOWS_E2E_DATABASES ?? '').split(',');
const graph = {
  name,
  context: 'function',
  inputs: [{ name: 'original', type: 'string' }],
  nodes: [
    {
      name: 'source',
      type: 'core:graphInput',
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
      type: 'core:graphProp',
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

let browser, page, panel;
const button = (name) => panel.getByRole('button', { name, exact: true });
const field = (name) => panel.getByLabel(name, { exact: true });
const node = (name) =>
  panel
    .locator('[data-canvas-node]')
    .getByRole('button', { name, exact: true });
const dialog = () => page.getByRole('alertdialog');
const card = (name) => panel.getByRole('region', { name, exact: true });
const flowButton = (name, region = panel) =>
  region.getByRole('button', { name: name ? `Flow: ${name}` : /^Flow: /, exact: true });
async function menu(item, trigger = 'More actions', region = panel) {
  await region.getByRole('button', { name: trigger, exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
async function discardEdits() {
  if (!(await dialog().waitFor({ timeout: 400 }).then(() => true, () => false))) return;
  await dialog().getByRole('button', { name: 'Discard' }).click();
  await dialog().waitFor({ state: 'hidden' });
}
async function newFlow(region = panel) {
  await flowButton(undefined, region).click();
  await page.getByRole('button', { name: 'New flow', exact: true }).click();
  await discardEdits();
  await flowButton('Untitled flow', region).waitFor();
}
async function openFlow(flowName, region = panel) {
  await flowButton(undefined, region).click();
  await page.getByRole('option', { name: flowName, exact: true }).click();
  await discardEdits();
}
async function renameFlow(value, region = panel) {
  await menu('Rename', 'More actions', region);
  const input = region.getByLabel('Flow name', { exact: true });
  await input.fill(value);
  await input.press('Enter');
  await flowButton(value, region).waitFor();
}
async function setOutput(name) {
  await menu('Inputs and output', 'Run options');
  await card('Inputs and output').getByRole('combobox', { name: 'Output' }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
const gql = (query, variables) =>
  page.evaluate(
    ([query, variables]) =>
      window.constructive.plugins.graphql('compute', query, variables),
    [query, variables]
  );
async function stores() {
  return (await gql('{ databaseGraphStores { nodes { id name databaseId } } }'))
    .databaseGraphStores.nodes;
}
async function findStore(storeName) {
  return (await stores()).find((store) => store.name === storeName);
}
async function draftCommit(store) {
  const data = await gql(
    `query($store:UUID!) {
    databaseGraphRefs(where:{storeId:{equalTo:$store}}) { nodes { commitId } }
  }`,
    { store: store.id }
  );
  const commit = data.databaseGraphRefs.nodes[0].commitId;
  const result = await gql(
    `query($commit:UUID!) {
    databaseGraphCommits(where:{id:{equalTo:$commit}}) { nodes { id treeId parentIds } }
  }`,
    { commit }
  );
  return result.databaseGraphCommits.nodes[0];
}
async function snapshot(store) {
  const id = (await draftCommit(store)).treeId;
  return (
    await gql(
      `query($id:UUID!) {
    databaseGraphObjects(where:{id:{equalTo:$id}}) { nodes { data } }
  }`,
      { id }
    )
  ).databaseGraphObjects.nodes[0].data;
}
async function save(storeName = name) {
  created.add(storeName);
  await button('Save draft').click();
  const prompt = card('Database ID').getByLabel('Database ID');
  await button('Saved').or(prompt).waitFor();
  if (await prompt.isVisible()) {
    await prompt.fill(database);
    await prompt.press('Enter');
    await button('Saved').waitFor();
  }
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
  await discardEdits();
  await flowButton(value.name).waitFor();
}
async function rename(label, value) {
  await field(label).fill(value);
  await field(label).press('Enter');
}
async function selectNode(name) {
  await node(name).click();
}

async function mountBoundFlows(databaseId, delayedOpens = []) {
  const sdk = `/@fs${resolve(desktop, 'packages/plugin-sdk/src/index.ts')}`;
  return page.evaluateHandle(async ({ databaseId, delayedOpens, sdk }) => {
    const modules = performance.getEntriesByType('resource').map(({ name }) => name);
    const react = modules.find((url) => /\/react\.js\?/.test(url));
    const dom = modules.find((url) => /\/react-dom_client\.js\?/.test(url));
    const [{ default: React }, { default: { createRoot } }, { PluginPanel }] = await Promise.all([
      import(react), import(dom), import('/src/plugins/plugin-panel.tsx'),
    ]);
    const element = document.createElement('div');
    element.id = 'flows-e2e-bound-project';
    element.className = 'fixed inset-0 z-50 flex flex-col bg-background';
    document.body.append(element);
    const root = createRoot(element);
    const project = { id: databaseId, name: 'Bound project', cwd: '.', databaseId };
    const pending = new Map();
    if (delayedOpens.length) {
      const [{ PluginHostProvider }, { getPlugin }] = await Promise.all([
        import(sdk), import('/src/plugins/registry.ts'),
      ]);
      const { Screen } = getPlugin('plugin:flows');
      const host = {
        project,
        async graphql(service, query, variables) {
          const request = /\bdatabaseGraphStores\s*[{(]/.test(query) ? 'catalog'
            : /\bdatabaseGraphRefs\s*\(/.test(query) ? variables.where.name.in[0] : undefined;
          if (delayedOpens.includes(request)) {
            await new Promise((resolve) => pending.set(request, resolve));
          }
          return window.constructive.plugins.graphql(service, query, variables);
        },
      };
      root.render(React.createElement(PluginHostProvider, { host }, React.createElement(Screen, { host })));
    } else {
      root.render(React.createElement(PluginPanel, { tab: 'plugin:flows', project }));
    }
    return { root, element, pending, delayedOpens };
  }, { databaseId, delayedOpens, sdk });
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
  await page.bringToFront();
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
  assert.ok(otherDatabase, 'Set FLOWS_E2E_DATABASES to two local database IDs, separated by a comma');
  panel = page.getByRole('region', { name: 'Flows', exact: true });
  if (!(await panel.isVisible())) {
    await page.getByRole('button', { name: 'Open a tool' }).click();
    await page.getByText('Flows', { exact: true }).click();
  }
  await flowButton().waitFor({ timeout: 20_000 });
});

after(async () => {
  try {
    if (page && created.size) {
      const failures = [];
      const denied = [];
      for (const storeId of runSources) {
        try {
          const data = await gql(
            `query($tag:String!){
              databaseFunctionGraphs(where:{description:{equalTo:$tag}}){nodes{name}}
              databaseFunctionGraphExecutions(where:{graph:{description:{equalTo:$tag}}}){nodes{id}}
            }`,
            { tag: `Desktop execution source store: ${storeId}` },
          );
          for (const graph of data.databaseFunctionGraphs.nodes) created.add(graph.name);
          const ids = data.databaseFunctionGraphExecutions.nodes.map(({ id }) => id);
          if (ids.length) {
            const { databaseFunctionGraphExecutions } = await gql(
              `query($ids:[UUID!]!){
                databaseFunctionGraphExecutions(where:{parentExecutionId:{in:$ids}}){nodes{graph{name}}}
              }`,
              { ids },
            );
            for (const { graph } of databaseFunctionGraphExecutions.nodes) {
              if (graph?.name.startsWith(`def_${subnetName}_`)) created.add(graph.name);
            }
          }
        } catch (error) {
          failures.push(`Find run copies for ${storeId}: ${error.message}`);
        }
      }
      for (const store of (await stores()).filter(({ name }) => created.has(name))) {
        try {
          const data = await gql(
            'mutation($id:UUID!){deleteDatabaseGraphStore(input:{id:$id}){databaseGraphStore{id}}}',
            { id: store.id }
          );
          assert.equal(data.deleteDatabaseGraphStore?.databaseGraphStore?.id, store.id);
        } catch (error) {
          const detail = `${store.name} (${store.id}): ${error.message}`;
          if (error.message.endsWith(deleteDenied)) denied.push(detail);
          else failures.push(detail);
        }
      }
      if (denied.length) console.warn(`Compute denied cleanup (no authenticated DELETE grant or RLS policy). Local test stores not removed:\n${denied.join('\n')}`);
      assert.deepEqual(failures, [], 'Could not clean up local test stores');
    }
  } finally {
    await browser?.close();
  }
});

test(
  'new blank flow is local until Save creates its store',
  options,
  async () => {
    await newFlow();
    await renameFlow(name);
    assert.equal(await findStore(name), undefined);
    await panel.getByText('This flow is empty').waitFor();
    assert.deepEqual((await save()).nodes, []);
  }
);

test('delete a saved flow after a confirmation', options, async () => {
  const storeName = `${name}-empty`;
  await newFlow();
  await renameFlow(storeName);
  await save(storeName);
  const store = await findStore(storeName);
  await menu('Delete');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  assert.equal((await findStore(storeName))?.id, store.id);
  await menu('Delete');
  await dialog().getByRole('button', { name: 'Delete' }).click();
  const refusal = panel.getByText(`Could not delete ${storeName}. The server doesn't allow this yet.`, { exact: true });
  await Promise.any([refusal.waitFor(), flowButton(storeName).waitFor({ state: 'detached' })]);
  assert.equal(!!(await findStore(storeName)), await refusal.isVisible());
});

test(
  'edit the flow name and persist it in the selected store',
  options,
  async () => {
    const store = await findStore(name);
    await openFlow(name);
    const renamed = `${name} renamed`;
    await renameFlow(renamed);
    assert.equal((await save(renamed)).name, renamed);
    assert.equal((await findStore(renamed)).id, store.id, 'The flow list shows the new name');
    await renameFlow(name);
    await save();
  }
);

test(
  'import arbitrary graph JSON locally and surface invalid JSON without overwriting it',
  options,
  async () => {
    await importGraph();
    await node('request').waitFor();
    const savedBefore = await snapshot(await findStore(name));
    await field('Import flow file').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{'),
    });
    await panel.getByText(/Could not import this file/).waitFor();
    await flowButton(name).waitFor();
    assert.deepEqual(await snapshot(await findStore(name)), savedBefore);
  }
);

test(
  'edit typed boolean, number, text and select properties and a GraphQL document',
  options,
  async () => {
    await importGraph({ ...graph, name: `${name}-properties`, edges: [] });
    await selectNode('request');
    await field('flag').click();
    await field('count').fill('3.5');
    await field('text').fill('edited');
    await field('document').fill('query { __typename }');
    await panel.locator('[data-graphql-highlight] span').getByText('query', { exact: true }).waitFor();
    await field('document').evaluate((input) => input.setSelectionRange(0, 0));
    await field('document').press('Tab');
    assert.equal(await field('document').inputValue(), '  query { __typename }');
    await field('document').fill('query {\n  __typename\n}');
    await selectNode('mode');
    await field('mode').click();
    await page.getByRole('option', { name: 'b', exact: true }).click();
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
    await button('Open original').click();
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
  await renameFlow('Exported flow');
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
    await menu('Export JSON');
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
  await openFlow('Hello (string template)');
  await node('string1').waitFor();
  await button('Save draft').waitFor();
  assert.deepEqual(
    (await stores()).map(({ id }) => id),
    before
  );
});

const canvas = () => panel.getByRole('region', { name: /^Flow canvas/ });
const status = () => panel.getByLabel('Graph status');
const edge = () => panel.getByRole('button', { name: /^Select edge / });
const port = (name, direction, key) => field(`${name} ${direction} ${key}`);
const fixture = {
  name: 'Canvas editing',
  nodes: [
    { name: 'left', type: 'test:left', meta: { x: 20, y: 45 }, outputs: [{ name: 'value', type: 'string' }] },
    { name: 'right', type: 'test:right', meta: { x: 295, y: 120 }, inputs: [{ name: 'value', type: 'string', optional: true }] },
  ],
  edges: [],
};
const wire = { src: { node: 'left', port: 'value' }, dst: { node: 'right', port: 'value' } };
const wired = { ...fixture, edges: [wire] };
const center = async (locator) => {
  const box = await locator.boundingBox();
  assert.ok(box, 'Expected a canvas element with bounds');
  return [box.x + box.width / 2, box.y + box.height / 2];
};
async function expectCounts(nodes, edges, selected) {
  await status().getByText(`${nodes} nodes, ${edges} edges, ${selected} selected`).waitFor({ state: 'attached' });
}

const nodeList = () => page.getByRole('dialog', { name: 'Add a node' });

test('filter the grouped node list and drop a node at the pointer', options, async () => {
  await importGraph(fixture);
  await button('Add').click();
  const search = nodeList().getByLabel('Search nodes');
  const group = nodeList().getByRole('button', { name: 'flow', exact: true });
  const branch = nodeList().locator('[data-palette-node]', { hasText: 'Route a value down' });
  await branch.waitFor();
  await group.click();
  assert.equal(await group.getAttribute('aria-expanded'), 'false');
  await branch.waitFor({ state: 'detached' });
  await group.click();
  assert.equal(await group.getAttribute('aria-expanded'), 'true');
  await search.fill('does-not-exist');
  await nodeList().getByText('No matching nodes').waitFor();
  await search.fill('route a value down');
  const box = await canvas().boundingBox();
  const x = box.x + box.width * 0.55;
  const y = box.y + 55;
  await branch.dragTo(canvas(), { targetPosition: { x: x - box.x, y: y - box.y } });
  const added = await node('branch1').boundingBox();
  assert.ok(added && Math.abs(added.x - x) < 6 && Math.abs(added.y - y) < 6, 'Drop should position the node at the pointer');
  await nodeList().waitFor({ state: 'hidden' });
});

test('every platform node can be added at once, and one undo removes them', options, async () => {
  await importGraph(fixture);
  await button('Add').click();
  await nodeList().getByRole('button', { name: 'Add every platform node' }).click();
  await status().getByText(/, 0 edges, [1-9]\d* selected/).waitFor({ state: 'attached' });
  await button('Undo').click();
  await status().getByText(/^2 nodes, 0 edges/).waitFor({ state: 'attached' });
});

test('Tab opens the node list with fuzzy search and keyboard navigation', options, async () => {
  await importGraph(fixture);
  await canvas().press('Tab');
  const search = nodeList().getByLabel('Search nodes');
  await search.fill('mth');
  await nodeList().getByRole('button', { name: /^add / }).waitFor();
  await search.press('ArrowDown');
  const active = await nodeList().locator('[data-palette-node][aria-current=true]').innerText();
  await search.press('Enter');
  await node(`${active.split('\n')[0]}1`).waitFor();
  await nodeList().waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Flow canvas'));
});

test('a new node is in view, also when the flow is wider than the canvas', options, async () => {
  const wide = Array.from({ length: 9 }, (_, x) => ({ name: `wide${x}`, type: 'const:string', meta: { x: x * 600, y: 0 } }));
  await importGraph({ ...graph, name: `${name}-wide`, nodes: wide, edges: [], definitions: [] });
  await button('Add').click();
  await page.keyboard.type('template');
  await page.keyboard.press('Enter');
  const added = node('template1');
  await added.waitFor();
  await new Promise((resolve) => setTimeout(resolve, 600));
  const [box, frame] = await Promise.all([added.boundingBox(), canvas().boundingBox()]);
  assert.ok(box.x >= frame.x && box.x + box.width <= frame.x + frame.width, JSON.stringify({ box, frame }));
});

test('the node list adds graph input, output and property boundaries', options, async () => {
  await importGraph(fixture);
  for (const kind of ['core:graphInput', 'core:graphOutput', 'core:graphProp']) {
    await button('Add').click();
    await nodeList().getByRole('button', { name: new RegExp(`^${kind} `) }).click();
    await node(`${kind}1`).waitFor();
  }
  await expectCounts(5, 0, 1);
});

test('ports show matching type color, optionality, and child-derived interfaces', options, async () => {
  await importGraph({ ...fixture, nodes: [...fixture.nodes, {
    name: 'nested', type: 'core:subnet', nodes: [
      { name: 'in', type: 'core:graphInput', props: [{ name: 'portName', value: 'text' }, { name: 'valueType', value: 'number' }] },
    ],
  }] });
  const input = port('right', 'input', 'value');
  const output = port('left', 'output', 'value');
  assert.equal(await input.getAttribute('title'), 'value: string (optional)');
  await input.locator('[data-port-knob=optional]').waitFor();
  const color = (element) => element.locator('[data-port-knob]').evaluate((knob) => getComputedStyle(knob).color);
  assert.equal(await color(input), await color(output));
  const compound = port('nested', 'input', 'text');
  assert.equal(await compound.getAttribute('title'), 'text: number');
  assert.notEqual(await color(compound), await color(input));
});

test('drag connects in both directions, previews the wire, and Escape cancels', options, async () => {
  for (const reverse of [false, true]) {
    await importGraph(fixture);
    const output = await center(port('left', 'output', 'value'));
    const input = await center(port('right', 'input', 'value'));
    const [from, to] = reverse ? [input, output] : [output, input];
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await panel.locator('[data-live-wire]').waitFor({ state: 'attached' }).catch(async (error) => {
      throw new Error(`No live wire dragging ${reverse ? 'input to output' : 'output to input'} (${from} → ${to})`, { cause: error });
    });
    if (!reverse) {
      await page.keyboard.press('Escape');
      await panel.locator('[data-live-wire]').waitFor({ state: 'detached' });
      await page.mouse.move(...to);
      await page.mouse.up();
      assert.equal(await edge().count(), 0);
      await page.mouse.move(...from);
      await page.mouse.down();
    }
    await page.mouse.move(...to, { steps: 8 });
    await page.mouse.up();
    await edge().waitFor({ state: 'attached' });
    await expectCounts(2, 1, 0);
  }
});

test('select an edge on the canvas and remove it with the keyboard', options, async () => {
  await importGraph(wired);
  const hit = await edge().evaluate((path) => {
    const p = path.getPointAtLength(path.getTotalLength() / 2);
    const point = p.matrixTransform(path.getScreenCTM());
    return [point.x, point.y];
  });
  await page.mouse.click(...hit);
  assert.equal(await edge().getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Delete');
  await expectCounts(2, 0, 0);
});

test('shift-click, box select, select all and drag a group together', options, async () => {
  await importGraph(wired);
  await node('left').click();
  await node('right').click({ modifiers: ['Shift'] });
  await expectCounts(2, 1, 2);
  const before = await Promise.all(['left', 'right'].map((name) => center(node(name))));
  await page.mouse.move(...before[0]);
  await page.mouse.down();
  await page.mouse.move(before[0][0] + 28, before[0][1] + 20, { steps: 5 });
  await page.mouse.up();
  const after = await Promise.all(['left', 'right'].map((name) => center(node(name))));
  const delta = after.map(([x, y], index) => [x - before[index][0], y - before[index][1]]);
  assert.ok(delta[0][0] > 12 && Math.abs(delta[0][0] - delta[1][0]) < 2);
  const bounds = await canvas().boundingBox();
  await page.mouse.click(bounds.x + 4, bounds.y + 4);
  await page.keyboard.down('Shift');
  await page.mouse.move(bounds.x + 5, bounds.y + 5);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width - 4, Math.min(bounds.y + bounds.height - 8, after[1][1] + 34), { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expectCounts(2, 1, 2);
  await page.mouse.click(bounds.x + 4, bounds.y + 4);
  await canvas().press('Control+a');
  await expectCounts(2, 1, 2);
});

test('duplicate and copy/paste preserve only internal wiring', options, async () => {
  await importGraph(wired);
  await canvas().press('Control+a');
  await canvas().press('Control+d');
  await expectCounts(4, 2, 2);
  await panel.getByRole('button', { name: 'Select edge left1.value → right1.value' }).waitFor({ state: 'attached' });
  await canvas().press('Control+c');
  await canvas().press('Control+v');
  await expectCounts(6, 3, 2);
  await panel.getByRole('button', { name: 'Select edge left2.value → right2.value' }).waitFor({ state: 'attached' });
});

test('L lays out the graph and the menu lists the keyboard shortcuts', options, async () => {
  await importGraph({ ...wired, nodes: wired.nodes.map((node, i) => ({ ...node, meta: { x: 290 - 260 * i, y: 60 } })) });
  await expectCounts(2, 1, 0);
  await menu('Keyboard shortcuts');
  await card('Keyboard shortcuts').getByText('Arrange').waitFor();
  await page.keyboard.press('Escape');
  await canvas().press('Control+a');
  await canvas().press('l');
  assert.ok((await center(node('left')))[0] < (await center(node('right')))[0]);
});

test('collapse to subnet, enter and go up, and navigate with breadcrumbs', options, async () => {
  await importGraph(wired);
  await node('right').click();
  await page.keyboard.press('Shift+c');
  await node('subnet1').waitFor();
  await expectCounts(2, 1, 1);
  await canvas().press('Enter');
  await panel.getByRole('navigation', { name: 'Group path' }).waitFor();
  await node('right').waitFor();
  await expectCounts(2, 1, 0);
  await canvas().press('u');
  await node('subnet1').waitFor();
  await node('subnet1').click();
  await canvas().press('Enter');
  await panel.getByRole('navigation').getByRole('button', { name: wired.name }).click();
  await node('subnet1').waitFor();
});

test(
  'the flow list shows a flow that was created after the panel opened',
  options,
  async () => {
    const storeName = `${name}-refresh`;
    created.add(storeName);
    await gql(
      `mutation($database:UUID!,$name:String!){
    createDatabaseGraphStore(input:{databaseGraphStore:{databaseId:$database,name:$name}}){databaseGraphStore{id}}
  }`,
      { database, name: storeName }
    );
    await flowButton().click();
    await page.getByRole('option', { name: storeName, exact: true }).waitFor();
    await page.keyboard.press('Escape');
  }
);

async function publish(prefix) {
  const graphName = `${prefix}-${name}`;
  created.add(graphName);
  const { databaseImportGraphJson } = await gql(
    'mutation($input:DatabaseImportGraphJsonInput!){databaseImportGraphJson(input:$input){result}}',
    { input: {
      databaseId: otherDatabase, name: graphName,
      graphJson: { name: graphName, nodes: [{ name: prefix, type: 'const:string' }], edges: [] },
    } },
  );
  assert.ok(databaseImportGraphJson.result);
  return { id: databaseImportGraphJson.result, graphName };
}

const unmount = ({ root, element, pending }) => {
  root.unmount();
  element.remove();
  for (const release of pending.values()) release();
};

test('refreshing the list keeps the open flow, and a save goes to the chosen flow', options, async () => {
  const previous = await publish('zPrevious');
  const fixture = await mountBoundFlows(otherDatabase);
  const scoped = page.locator('#flows-e2e-bound-project');
  const scopedButton = (name) => scoped.getByRole('button', { name, exact: true });
  try {
    await openFlow(previous.graphName, scoped);
    await scopedButton('zPrevious').waitFor();
    const next = await publish('aNext');
    await flowButton(previous.graphName, scoped).click();
    const option = page.getByRole('option', { name: next.graphName, exact: true });
    await option.waitFor();
    await scopedButton('zPrevious').waitFor();
    await option.click();
    await scopedButton('aNext').waitFor();
    await renameFlow('Edited after refresh', scoped);
    await scopedButton('Save draft').click();
    await scopedButton('Saved').waitFor();
    const { databaseGraphRefs } = await gql(
      `query($database:UUID!,$name:String!){databaseGraphRefs(where:{
        databaseId:{equalTo:$database},name:{equalTo:$name}
      }){nodes{storeId commitId}}}`,
      { database: otherDatabase, name: `desktop-draft:${next.id}` },
    );
    const ref = databaseGraphRefs.nodes[0];
    assert.ok(ref?.commitId, 'Saved a draft for the newly selected flow');
    const { databaseGraphCommits } = await gql(
      'query($id:UUID!){databaseGraphCommits(where:{id:{equalTo:$id}}){nodes{treeId}}}',
      { id: ref.commitId },
    );
    const { databaseGraphObjects } = await gql(
      'query($id:UUID!){databaseGraphObjects(where:{id:{equalTo:$id}}){nodes{data}}}',
      { id: databaseGraphCommits.nodes[0].treeId },
    );
    const saved = databaseGraphObjects.nodes[0].data;
    assert.equal(saved.name, 'Edited after refresh');
    assert.deepEqual(saved.nodes.map(({ name }) => name), ['aNext']);
  } finally {
    await fixture.evaluate(unmount);
    await fixture.dispose();
  }
});

test('going back before another flow opens keeps the current flow', options, async () => {
  const first = await publish('aFirst');
  const second = await publish('zSecond');
  const secondDraft = `desktop-draft:${second.id}`;
  const fixture = await mountBoundFlows(otherDatabase, [secondDraft]);
  const scoped = page.locator('#flows-e2e-bound-project');
  const flows = scoped.getByRole('region', { name: 'Flows', exact: true });
  try {
    await openFlow(first.graphName, scoped);
    await scoped.getByRole('button', { name: 'aFirst', exact: true }).waitFor();
    await openFlow(second.graphName, scoped);
    await flows.and(page.locator('[aria-busy=true]')).waitFor();
    await openFlow(first.graphName, scoped);
    await flows.and(page.locator('[aria-busy=false]')).waitFor();
    await fixture.evaluate(({ pending }, draft) => pending.get(draft)(), secondDraft);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await scoped.getByRole('button', { name: 'aFirst', exact: true }).waitFor();
    assert.equal(await scoped.getByRole('button', { name: 'zSecond', exact: true }).count(), 0);
  } finally {
    await fixture.evaluate(unmount);
    await fixture.dispose();
  }
});

const historyStoreName = `${name}-commits`;
const versions = () => card('Versions');
const version = (id) => versions().locator(`button[title="${id}"]`);
const current = (id) => versions().locator(`button[title="${id}"][aria-pressed=true]`);
async function toggleAutosave() {
  await button('More actions').click();
  await page.getByRole('menuitemcheckbox', { name: 'Autosave' }).click();
  await page.keyboard.press('Escape');
}

test('autosave debounces edits to the open flow and can be switched off', options, async () => {
  await importGraph({
    name: historyStoreName,
    nodes: [{ name: 'text', type: 'const:string', props: [{ name: 'value', type: 'string', value: 'start' }] }],
    edges: [],
  });
  await button('More actions').click();
  await page.getByRole('menuitem', { name: 'Rename' }).hover();
  assert.equal(await page.getByRole('menuitemcheckbox').count(), 0, 'an unsaved flow must not autosave');
  await page.keyboard.press('Escape');
  await save(historyStoreName);
  const store = await findStore(historyStoreName);
  const first = await draftCommit(store);
  await toggleAutosave();
  await selectNode('text');
  await field('value').fill('intermediate');
  await field('value').fill('final');
  assert.equal((await draftCommit(store)).id, first.id, 'must not commit immediately');
  await button('Saved').waitFor();
  const second = await draftCommit(store);
  assert.deepEqual(second.parentIds, [first.id], 'intermediate edit must not create a commit');
  assert.equal((await snapshot(store)).nodes[0].props[0].value, 'final');
  await toggleAutosave();
  await field('value').fill('not saved');
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal((await draftCommit(store)).id, second.id);
});

test('undo and redo step through edits and opened versions', options, async () => {
  const store = await findStore(historyStoreName);
  const tip = await draftCommit(store);
  const [first] = tip.parentIds;
  await field('value').fill('typed');
  await canvas().press('Control+z');
  assert.equal(await field('value').inputValue(), 'final', 'typing in one field undoes in one step');
  await menu('Versions');
  await version(first).click();
  await current(first).waitFor();
  await selectNode('text');
  assert.equal(await field('value').inputValue(), 'start');
  await canvas().press('Control+z');
  assert.equal(await field('value').inputValue(), 'final');
  await canvas().press('Control+y');
  assert.equal(await field('value').inputValue(), 'start');
  await button('Undo').click();
  await button('Saved').waitFor();
});

test('saving from an older version forks its history', options, async () => {
  const store = await findStore(historyStoreName);
  const oldTip = await draftCommit(store);
  await menu('Versions');
  await version(oldTip.parentIds[0]).click();
  await versions().getByText(/removes the newer versions/).waitFor();
  await save(historyStoreName);
  const fork = await draftCommit(store);
  assert.notEqual(fork.id, oldTip.id);
  assert.deepEqual(fork.parentIds, oldTip.parentIds);
  await current(fork.id).waitFor();
  assert.equal(await version(oldTip.id).count(), 0);
  if (process.env.FLOWS_E2E_SAVED_SCREENSHOT) {
    await panel.screenshot({ path: process.env.FLOWS_E2E_SAVED_SCREENSHOT });
  }
  await openFlow(name);
  await openFlow(historyStoreName);
  await selectNode('text');
  assert.equal(await field('value').inputValue(), 'start');
});

test('browsing versions with autosave on keeps the draft', options, async () => {
  const store = await findStore(historyStoreName);
  const tip = await draftCommit(store);
  await toggleAutosave();
  try {
    await menu('Versions');
    await version(tip.parentIds[0]).click();
    await current(tip.parentIds[0]).waitFor();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal((await draftCommit(store)).id, tip.id, 'opening a version is not an edit');
    await version(tip.id).click();
    await current(tip.id).waitFor();
  } finally {
    await toggleAutosave();
  }
});

test('undoing back to a version after saving another keeps its ancestry', options, async () => {
  const store = await findStore(historyStoreName);
  const tip = await draftCommit(store);
  await menu('Versions');
  await version(tip.parentIds[0]).click();
  await current(tip.parentIds[0]).waitFor();
  await selectNode('text');
  await field('value').fill('branch');
  await save(historyStoreName);
  const branch = await draftCommit(store);
  assert.deepEqual(branch.parentIds, tip.parentIds);
  await canvas().press('Control+z');
  await canvas().press('Control+z');
  await toggleAutosave();
  try {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal((await draftCommit(store)).id, branch.id, 'undoing back to a version is not an edit');
  } finally {
    await toggleAutosave();
  }
  await selectNode('text');
  await field('value').fill('restored');
  await save(historyStoreName);
  assert.deepEqual((await draftCommit(store)).parentIds, [tip.id]);
});

test('autosave saves the undo of a saved edit', options, async () => {
  const store = await findStore(historyStoreName);
  const before = await draftCommit(store);
  await toggleAutosave();
  try {
    await selectNode('text');
    await field('value').fill('autosaved');
    await button('Saved').waitFor();
    const edit = await draftCommit(store);
    assert.deepEqual(edit.parentIds, [before.id]);
    await canvas().press('Control+z');
    let undone = edit;
    for (let tries = 0; undone.id === edit.id && tries < 20; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      undone = await draftCommit(store);
    }
    assert.deepEqual(undone.parentIds, [edit.id], 'undoing a saved edit is an edit');
    assert.equal((await snapshot(store)).nodes[0].props[0].value, 'restored');
  } finally {
    await toggleAutosave();
  }
});

const debugFlow = {
  name: `${name}-debug`,
  context: 'function',
  nodes: [
    { name: 'leftInput', type: 'core:graphInput', props: [
      { name: 'portName', type: 'string', value: 'left' },
      { name: 'value', type: 'number', value: 2 },
    ] },
    { name: 'rightInput', type: 'core:graphInput', props: [
      { name: 'portName', type: 'string', value: 'right' },
      { name: 'value', type: 'number', value: 3 },
    ] },
    { name: 'sumStep', type: 'math:add', props: [] },
    { name: 'firstOutput', type: 'core:graphOutput', props: [] },
    { name: 'secondOutput', type: 'core:graphOutput', props: [] },
  ],
  edges: [
    { src: { node: 'leftInput', port: 'value' }, dst: { node: 'sumStep', port: 'a' } },
    { src: { node: 'rightInput', port: 'value' }, dst: { node: 'sumStep', port: 'b' } },
    { src: { node: 'leftInput', port: 'value' }, dst: { node: 'firstOutput', port: 'value' } },
    { src: { node: 'sumStep', port: 'sum' }, dst: { node: 'secondOutput', port: 'value' } },
  ],
};
const highlighted = () => canvas().locator('[data-output-target]');
const inputs = () => card('Inputs and output').getByLabel('Inputs (JSON)');
const runDetails = () => card('Run details');
const preview = () => card('Preview');

test('local preview defaults to the first output, highlights the chosen target, and validates required inputs', options, async () => {
  await importGraph(debugFlow);
  await highlighted().getByRole('button', { name: 'firstOutput', exact: true }).waitFor();
  await menu('Preview locally', 'Run options');
  await preview().getByText('2', { exact: true }).waitFor();
  await setOutput('secondOutput');
  await highlighted().getByRole('button', { name: 'secondOutput', exact: true }).waitFor();
  await menu('Preview locally', 'Run options');
  await preview().getByText('5', { exact: true }).waitFor();
  await importGraph({ ...debugFlow, edges: debugFlow.edges.slice(1) });
  await setOutput('secondOutput');
  await menu('Preview locally', 'Run options');
  await preview().getByRole('alert').getByText(/Graph is not ready to run:[\s\S]+sumStep/).waitFor();
});

test('editing boundary values and JSON overrides refreshes the selected output in its card', options, async () => {
  await importGraph(debugFlow);
  await node('left').click();
  await field('value').fill('7');
  await menu('Inputs and output', 'Run options');
  assert.deepEqual(JSON.parse(await inputs().inputValue()), { left: 7, right: 3 });
  await card('Inputs and output').getByRole('button', { name: 'Close' }).click();
  await node('secondOutput').click();
  const evaluated = panel.getByRole('region', { name: 'Evaluated output' });
  await evaluated.getByText('Not evaluated').waitFor();
  await button('Refresh output').click();
  await evaluated.getByText('10', { exact: true }).waitFor();
  await menu('Inputs and output', 'Run options');
  await inputs().fill('{"left":9}');
  await card('Inputs and output').getByRole('button', { name: 'Close' }).click();
  await node('secondOutput').click();
  await button('Refresh output').click();
  await evaluated.getByText('12', { exact: true }).waitFor();
});

test('server run uses the chosen output and editable inputs, renders the overlay and inspects a step', { timeout: 55_000 }, async () => {
  await importGraph(debugFlow);
  await save(debugFlow.name);
  const store = await findStore(debugFlow.name);
  runSources.add(store.id);
  await menu('Past runs');
  await card('Past runs').getByText('No runs yet', { exact: true }).waitFor();
  await setOutput('secondOutput');
  await inputs().fill('[]');
  await button('Run').click();
  await panel.getByText('Enter run inputs as a JSON object.', { exact: true }).waitFor();
  await inputs().fill('{"right":8}');
  await button('Run').click();
  await panel.getByRole('button', { name: /^Finished in/ }).click({ timeout: 35_000 });
  const execution = (await gql(
    `query($tag:String!){ databaseFunctionGraphExecutions(where:{graph:{description:{equalTo:$tag}}}) {
      nodes { id outputNode outputPayload inputPayload status }
    } }`,
    { tag: `Desktop execution source store: ${store.id}` },
  )).databaseFunctionGraphExecutions.nodes[0];
  assert.equal(execution.outputNode, 'secondOutput');
  assert.deepEqual(execution.inputPayload, { left: 2, right: 8 });
  assert.equal(execution.status, 'completed');
  assert.match(JSON.stringify(execution.outputPayload), /\b10\b/);
  await canvas().locator('[data-node-execution=completed]').first().waitFor();
  const delivered = canvas().locator('[data-edge-execution=delivered]').first();
  await delivered.waitFor({ state: 'attached' });
  await runDetails().getByRole('button', { name: 'sumStep, completed' }).click();
  const step = panel.getByRole('region', { name: 'Step details: sumStep' });
  await step.getByText('Result', { exact: true }).waitFor();
  const animation = runDetails().getByRole('switch', { name: 'Animate the wires' });
  await animation.click();
  assert.equal(await animation.getAttribute('aria-checked'), 'false');
  const overlay = runDetails().getByRole('switch', { name: 'Show on the canvas' });
  await overlay.click();
  await delivered.waitFor({ state: 'detached' });
  await overlay.click();
  await delivered.waitFor({ state: 'attached' });
  if (process.env.FLOWS_E2E_SCREENSHOT) {
    await step.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: process.env.FLOWS_E2E_SCREENSHOT });
  }
});

test('past runs restore the state of a run after it was cleared', options, async () => {
  await button('Clear run').click();
  await runDetails().waitFor({ state: 'detached' });
  assert.equal(await canvas().locator('[data-node-execution]').count(), 0);
  await menu('Past runs');
  await card('Past runs').getByRole('button').nth(1).click();
  await runDetails().getByRole('button', { name: 'sumStep, completed' }).waitFor();
  await canvas().locator('[data-edge-execution=delivered]').first().waitFor({ state: 'attached' });
});

test('type an input, run only that step, and follow a wire from its card', { timeout: 55_000 }, async () => {
  const storeName = `${name}-step`;
  await importGraph({ ...debugFlow, name: storeName });
  await selectNode('sumStep');
  await button('Delete rightInput.value → sumStep.b').click();
  await field('b').fill('40');
  await save(storeName);
  runSources.add((await findStore(storeName)).id);
  await button('Run this step').click();
  await button('Show sum').getByText('42', { exact: true }).waitFor({ timeout: 35_000 });
  assert.equal(await canvas().locator('[data-node-execution]').count(), 1);
  await button('Open left').click();
  await field('Boundary port name').waitFor();
  assert.equal(await field('Boundary port name').inputValue(), 'left');
});

test('inspect what ran inside a group', { timeout: 55_000 }, async () => {
  const storeName = `${name}-child`;
  await importGraph({ ...debugFlow, name: storeName });
  await node('sumStep').click();
  await page.keyboard.press('Shift+c');
  await node('subnet1').waitFor();
  await node('subnet1').click();
  await rename('Node name', subnetName);
  await save(storeName);
  const store = await findStore(storeName);
  runSources.add(store.id);
  await setOutput('secondOutput');
  await button('Run').click();
  await panel.getByRole('button', { name: /^Finished in/ }).click({ timeout: 35_000 });
  await runDetails().getByRole('button', { name: `${subnetName}, completed` }).click();
  const step = panel.getByRole('region', { name: `Step details: ${subnetName}` });
  await step.locator('summary').first().click();
  await step.locator('details').getByText('Result', { exact: true }).waitFor();
});

test('the list shows the open flow\'s database, unless the project has its own', options, async () => {
  const otherName = `${name}-other-database`;
  created.add(otherName);
  const { createDatabaseGraphStore } = await gql(
    `mutation($database:UUID!,$name:String!){
      createDatabaseGraphStore(input:{databaseGraphStore:{databaseId:$database,name:$name}}){
        databaseGraphStore { id }
      }
    }`,
    { database: otherDatabase, name: otherName },
  );
  assert.ok(createDatabaseGraphStore.databaseGraphStore.id);
  await openFlow(name);
  await flowButton(name).click();
  const other = page.getByRole('option', { name: otherName, exact: true });
  await page.getByRole('option', { name, exact: true }).waitFor();
  assert.equal(await other.count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('option').first().waitFor({ state: 'detached' });

  const fixture = await mountBoundFlows(otherDatabase);
  try {
    const scoped = page.locator('#flows-e2e-bound-project');
    await flowButton(undefined, scoped).click();
    await other.waitFor();
    assert.equal(await page.getByRole('option', { name, exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    const savedName = `${name}-bound-save`;
    created.add(savedName);
    await newFlow(scoped);
    await renameFlow(savedName, scoped);
    await scoped.getByRole('button', { name: 'Save draft', exact: true }).click();
    await scoped.getByRole('button', { name: 'Saved', exact: true }).waitFor();
    assert.equal((await findStore(savedName)).databaseId, otherDatabase);
  } finally {
    await fixture.evaluate(unmount);
    await fixture.dispose();
  }
});
