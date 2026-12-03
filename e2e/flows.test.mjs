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
const deleteDenied = 'You do not have permission to do that.';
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
      const failures = [];
      const denied = [];
      for (const store of (await stores()).filter(({ name }) => created.has(name))) {
        try {
          const data = await gql(
            'mutation($id:UUID!){deleteFunctionGraphStore(input:{id:$id}){functionGraphStore{id}}}',
            { id: store.id }
          );
          assert.equal(data.deleteFunctionGraphStore?.functionGraphStore?.id, store.id);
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
  const refusal = panel.getByText(deleteDenied, { exact: true });
  const option = field('Store')
    .locator('option')
    .filter({ hasText: storeName });
  await Promise.any([refusal.waitFor(), option.waitFor({ state: 'detached' })]);
  if (await refusal.isVisible()) {
    await button('Cancel').click();
    assert.equal((await findStore(storeName))?.id, store.id);
    assert.fail(`Compute rejected deleteFunctionGraphStore: ${deleteDenied}`);
  }
  assert.equal(await findStore(storeName), undefined);
});

test(
  'edit the flow name and persist it in the selected store',
  options,
  async () => {
    const store = await findStore(name);
    await field('Store').selectOption(store.id);
    const renamed = `${name} renamed`;
    await field('Flow name').fill(renamed);
    assert.equal((await save()).name, renamed);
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
  await status().getByText(`${nodes} nodes · ${edges} edges · ${selected} selected`, { exact: false }).waitFor();
}

test('filter a grouped palette, read metadata, and drop a node at the pointer', options, async () => {
  await importGraph(fixture);
  await button('Node palette').click();
  const search = field('Search nodes');
  await search.fill('does-not-exist');
  await panel.getByText('No matching nodes').waitFor();
  await search.fill('route a value down');
  await panel.getByRole('heading', { name: 'flow', exact: true }).waitFor();
  const entry = panel.getByRole('button', { name: /flow:branch.*Route a value.*(?:Local|Platform)/ });
  const box = await canvas().boundingBox();
  const x = box.x + box.width * 0.55;
  const y = box.y + 55;
  await entry.dragTo(canvas(), { targetPosition: { x: x - box.x, y: y - box.y } });
  const added = await node('branch1').boundingBox();
  assert.ok(added && Math.abs(added.x - x) < 6 && Math.abs(added.y - y) < 6, 'Drop should position the node at the pointer');
});

test('Load All inserts the platform catalog into the graph', options, async () => {
  await importGraph(fixture);
  const options = field('Add node').locator('option[value]:not([value=""])');
  await options.first().waitFor({ state: 'attached' });
  const count = await options.count();
  assert.ok(count > 0);
  await button('Node palette').click();
  await button('Load All').click();
  await expectCounts(count + 2, 0, count);
});

test('Tab quick insert supports fuzzy search and keyboard navigation', options, async () => {
  await importGraph(fixture);
  await canvas().press('Tab');
  const dialog = panel.getByRole('dialog', { name: 'Quick insert' });
  const search = dialog.getByLabel('Search nodes');
  await search.fill('mth');
  await dialog.getByRole('button', { name: /^math:add/ }).waitFor();
  await search.press('ArrowDown');
  const active = await dialog.locator('[data-palette-node][aria-current=true]').innerText();
  assert.match(active, /^math:/);
  await search.press('Enter');
  await node(`${active.split(/[\s\n]/)[0].split(':')[1]}1`).waitFor();
  await dialog.waitFor({ state: 'hidden' });
});

test('palette authors graph input, output and property boundaries', options, async () => {
  await importGraph(fixture);
  await button('Node palette').click();
  const palette = panel.getByRole('region', { name: 'Node palette' });
  await palette.getByRole('heading', { name: 'Boundaries' }).waitFor();
  for (const kind of ['graphInput', 'graphOutput', 'graphProp']) {
    await palette.getByRole('button', { name: new RegExp(`^${kind} .*Boundary`) }).click();
    await node(`${kind}1`).waitFor();
  }
  await expectCounts(5, 0, 1);
});

test('ports show matching type color, optionality, and child-derived interfaces', options, async () => {
  await importGraph({ ...fixture, nodes: [...fixture.nodes, {
    name: 'nested', type: 'subnet', nodes: [
      { name: 'in', type: 'graphInput', props: [{ name: 'portName', value: 'text' }, { name: 'valueType', value: 'number' }] },
    ],
  }] });
  const input = port('right', 'input', 'value');
  const output = port('left', 'output', 'value');
  assert.equal(await input.getAttribute('title'), 'value: string (optional)');
  assert.match(await input.innerText(), /○/);
  const color = (element) => element.locator('span').evaluate((span) => getComputedStyle(span).color);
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

test('L lays out the graph and the status bar shows counts and shortcut hints', options, async () => {
  await importGraph({ ...wired, nodes: wired.nodes.map((node, i) => ({ ...node, meta: { x: 290 - 260 * i, y: 60 } })) });
  await expectCounts(2, 1, 0);
  await status().getByText(/Tab insert.*L layout selection.*Shift\+C subnet/).waitFor();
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
  await panel.getByRole('navigation', { name: 'Graph path' }).waitFor();
  await node('right').waitFor();
  await expectCounts(2, 1, 0);
  await canvas().press('u');
  await node('subnet1').waitFor();
  await node('subnet1').click();
  await canvas().press('Enter');
  await button('Root').click();
  await node('subnet1').waitFor();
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
