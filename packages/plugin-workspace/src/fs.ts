// A small in-memory project tree so the prototype has files and folders to
// show. Nothing here touches the disk.

type Dir = { [name: string]: Dir | string };

const TREE: Dir = {
  workspace: {
    'README.md':
      '# Acme\n\nA monorepo with a web app, a database package and flows.\n',
    'package.json':
      '{\n  "name": "acme",\n  "private": true,\n  "packageManager": "pnpm@10.18.3"\n}\n',
    apps: {
      web: {
        'package.json':
          '{\n  "name": "@acme/web",\n  "scripts": { "dev": "next dev" }\n}\n',
        src: {
          'app.tsx':
            "import { Routes } from './routes';\n\nexport function App() {\n  return (\n    <main className='app'>\n      <h1>Acme</h1>\n      <Routes />\n    </main>\n  );\n}\n",
          'routes.tsx':
            "import { Orders } from './orders';\n\nexport function Routes() {\n  return <Orders limit={20} />;\n}\n",
          'orders.tsx':
            "import { useOrders } from '@acme/db';\n\nexport function Orders({ limit }: { limit: number }) {\n  const orders = useOrders({ first: limit });\n  return (\n    <ul>\n      {orders.map((order) => (\n        <li key={order.id}>{order.total}</li>\n      ))}\n    </ul>\n  );\n}\n",
        },
      },
      api: {
        'package.json': '{\n  "name": "@acme/api"\n}\n',
        src: {
          'server.ts':
            "import { createServer } from 'node:http';\n\ncreateServer().listen(3000);\n",
        },
      },
    },
    packages: {
      db: {
        'pgpm.plan':
          '%project=acme-db\n\nschemas/app/tables/orders 2026-12-01T00:00:00Z\n',
        'schema.sql':
          'CREATE TABLE app.orders (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  customer_id uuid NOT NULL,\n  total numeric(12, 2) NOT NULL,\n  created_at timestamptz NOT NULL DEFAULT now()\n);\n\nALTER TABLE app.orders ENABLE ROW LEVEL SECURITY;\n',
        'seed.sql':
          'INSERT INTO app.orders (customer_id, total)\nVALUES (gen_random_uuid(), 42.00);\n',
      },
      ui: {
        'button.tsx':
          'export function Button(props: { label: string }) {\n  return <button>{props.label}</button>;\n}\n',
      },
    },
    flows: {
      'onboarding.flow.json':
        '{\n  "name": "onboarding",\n  "nodes": [\n    { "name": "signup", "type": "core:graphInput" },\n    { "name": "welcome", "type": "email:send" }\n  ],\n  "edges": []\n}\n',
    },
  },
};

export const HOME = '/workspace';

export function resolvePath(cwd: string, path: string): string {
  const parts = (path.startsWith('/') ? path : `${cwd}/${path}`).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}

function entry(path: string): Dir | string | undefined {
  let current: Dir | string = TREE;
  for (const part of path.split('/').filter(Boolean)) {
    if (typeof current === 'string') return undefined;
    current = current[part];
    if (current === undefined) return undefined;
  }
  return current;
}

export const isDir = (path: string) => typeof entry(path) === 'object';
export const isFile = (path: string) => typeof entry(path) === 'string';
export const readFile = (path: string) => {
  const found = entry(path);
  return typeof found === 'string' ? found : undefined;
};

export type DirEntry = { name: string; path: string; dir: boolean };

export function listDir(path: string): DirEntry[] {
  const found = entry(path);
  if (typeof found !== 'object') return [];
  return Object.keys(found)
    .map((name) => ({
      name,
      path: resolvePath(path, name),
      dir: typeof found[name] === 'object',
    }))
    .sort(
      (a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)
    );
}
