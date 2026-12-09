import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import type { Command, WorkspaceServices } from '../commands.ts';
import { arg, defineCommand } from '../define.ts';
import type { WorkspaceExtension } from '../extension.ts';
import { allPanes, nodeAt, setContext } from '../model.ts';
import { bind, complete, parseLine } from '../parse.ts';
import {
  PaneProvider,
  shallowEqual,
  useCommand,
  useCommandEffect,
  useHistory,
  usePaneContext,
  useWorkspace,
  WorkspaceProvider,
} from '../react.ts';
import { createWorkspaceStore, memoryPersistence } from '../store.ts';
import { parseScript, quote } from '../syntax.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

declare module '../commands.ts' {
  interface WorkspaceServices {
    files?: { read(path: string, signal: AbortSignal): Promise<string> };
  }
}

const greet = defineCommand({
  name: 'demo.greet',
  aliases: ['greet'],
  summary: 'Print a greeting.',
  mutates: false,
  args: {
    names: arg.array(arg.string()).variadic(),
    times: arg.number().default(1).alias('n'),
    loud: arg.boolean().optional().alias('l'),
    tone: arg.enum(['warm', 'dry']).optional(),
  },
  run: (state, { names, times, loud, tone }) => {
    // The compiler knows each of these: no cast.
    const text = `hi ${names.join(' ')}`.repeat(times);
    const toned: 'warm' | 'dry' | undefined = tone;
    return {
      state,
      output: `${loud ? text.toUpperCase() : text}${toned ?? ''}`,
    };
  },
});

const read = defineCommand({
  name: 'demo.read',
  aliases: ['read'],
  summary: 'Print a file, read by the host.',
  args: { path: arg.path().positional() },
  async effect({ path }, { services, signal, print }) {
    print(`reading ${path}`);
    return services.files.read(path, signal);
  },
});

const demo: WorkspaceExtension = { id: 'demo', commands: [greet, read] };

function storeWith(files: Record<string, string> = {}) {
  const store = createWorkspaceStore({
    extensions: [demo],
    services: {
      files: {
        read: async (path) => {
          if (!(path in files)) throw new Error(`No file ${path}.`);
          return files[path];
        },
      },
    },
  });
  store.runLine('insert right editor --name a');
  store.runLine('insert right editor --name b');
  return store;
}

test('a script is statements of words, each with its place in the text', () => {
  const { statements, errors } = parseScript('insert right; focus "/a b" # x');
  assert.deepEqual(errors, []);
  assert.equal(statements.length, 2);
  const [, second] = statements;
  assert.equal(second.kind, 'command');
  if (second.kind !== 'command') return;
  assert.deepEqual(
    second.words.map((w) => [w.text, w.quoted, w.from, w.to]),
    [
      ['focus', false, 14, 19],
      ['/a b', true, 20, 26],
    ]
  );
  // A ";" in quotes or in a JSON command is text.
  assert.equal(parseScript('set title "a;b"').statements.length, 1);
  assert.equal(
    parseScript('{"name":"x","args":{"t":"a;b}"}}; up').statements.length,
    2
  );
});

test('text still being typed gives what was read plus the problem', () => {
  const { statements, errors } = parseScript('insert right; set title "ab');
  assert.equal(statements.length, 2);
  assert.deepEqual(errors, [
    { from: 24, to: 27, message: 'A quote is not closed.' },
  ]);
});

test('pipes and && are refused by name, and pass as text when quoted', () => {
  const store = storeWith();
  const piped = store.runLine('panes | grep a');
  assert.equal(piped.ok, false);
  if (piped.ok === false) {
    assert.match(piped.error.message, /Pipes are not supported/);
    assert.equal(piped.error.code, 'syntax');
  }
  const and = store.runLine('up && panes');
  assert.equal(and.ok === false && /Use ";"/.test(and.error.message), true);
  assert.equal(store.runLine('set title "a | b" --target /a').ok, true);
});

test('quote writes a value the parser reads back as one word', () => {
  for (const value of [
    'plain',
    'two words',
    'a"b',
    "it's",
    '--flag',
    'a;b',
    '',
  ]) {
    const { statements } = parseScript(`x ${quote(value)}`);
    const [statement] = statements;
    assert.equal(statement.kind, 'command');
    if (statement.kind === 'command')
      assert.deepEqual(
        statement.words.map((w) => w.text),
        ['x', value]
      );
  }
});

test('flags bind as --key value, --key=value, --no-key and short aliases', () => {
  const store = storeWith();
  const state = store.getSnapshot();
  const args = (line: string) => {
    const parsed = parseLine(line, state, store.registry);
    if (parsed.ok === false) throw new Error(parsed.error.message);
    return parsed.command.args;
  };
  assert.deepEqual(args('greet ann --times 2'), { names: ['ann'], times: 2 });
  assert.deepEqual(args('greet ann --times=2'), { names: ['ann'], times: 2 });
  assert.deepEqual(args('greet ann -n 2 -l'), {
    names: ['ann'],
    times: 2,
    loud: true,
  });
  assert.deepEqual(args('greet ann -ln 2'), {
    names: ['ann'],
    times: 2,
    loud: true,
  });
  assert.deepEqual(args('greet ann --no-loud'), {
    names: ['ann'],
    loud: false,
  });
  // The variadic argument takes every bare word; "--" ends the flags.
  assert.deepEqual(args('greet ann bob -- --cy'), {
    names: ['ann', 'bob', '--cy'],
  });
  // A quoted word is a value even when it looks like a flag.
  assert.deepEqual(args('greet "--ann"'), { names: ['--ann'] });
});

test('a value of the wrong type is refused where it is, not passed as null', () => {
  const store = storeWith();
  const state = store.getSnapshot();
  const error = (line: string) => {
    const parsed = parseLine(line, state, store.registry);
    assert.equal(parsed.ok, false);
    return parsed.ok === false ? parsed.error : null;
  };
  const number = error('greet ann --times x');
  assert.match(number.message, /"times" must be a number, not "x"/);
  assert.deepEqual(number.span, { from: 18, to: 19 });
  assert.match(error('resize /a 1,x').message, /must be a number/);
  assert.match(error('greet ann --tone=cold').message, /one of warm, dry/);
  assert.match(error('insert bogus').message, /insert: /);
  assert.match(error('greet ann --nope').message, /unknown flag --nope/);
  assert.match(error('greet ann -x').message, /unknown flag -x/);
  assert.match(error('greet ann -nl').message, /-n needs a value/);
  assert.equal(error('gree ann').code, 'unknown_command');
  // The canonical form is checked the same way.
  const sent = store.dispatch({
    name: 'demo.greet',
    args: { names: ['a'], times: Number.NaN },
  });
  assert.equal(sent.ok, false);
});

test('a script runs in order, each command on what the one before left', () => {
  const store = storeWith();
  const ran = store.runLine(
    'group /a --name box; enter /box; insert right editor --name c; panes'
  );
  assert.equal(ran.ok, true);
  // "c" went into the group the script entered, not the one it started in.
  assert.ok(nodeAt(store.getSnapshot().graph, '/box/c'));
  assert.match(ran.ok ? ran.output : '', /c/);

  // It stops at the first command that fails, and keeps what ran before it.
  const before = allPanes(store.getSnapshot().graph).length;
  const failed = store.runLine(
    'insert right editor --name d; focus /nope; insert right editor --name e'
  );
  assert.equal(failed.ok, false);
  assert.equal(allPanes(store.getSnapshot().graph).length, before + 1);
  // A syntax problem anywhere means none of it runs.
  const broken = store.runLine('insert right editor --name f; set title "x');
  assert.equal(broken.ok, false);
  assert.equal(allPanes(store.getSnapshot().graph).length, before + 1);
});

test('completion reads only the command being typed', () => {
  const store = storeWith();
  const state = store.getSnapshot();
  const values = (line: string) =>
    complete(line, state, store.registry).map((item) => item.value);
  assert.ok(values('up; ins').includes('insert'));
  assert.deepEqual(values('up; insert l'), ['left']);
  assert.ok(values('up; ').includes('insert'));
  assert.deepEqual(values('greet a --tone=w'), ['--tone=warm']);
});

test('a defined command is its own typed creator', () => {
  const command: Command = greet({ names: ['ann'], loud: true });
  assert.deepEqual(command, {
    name: 'demo.greet',
    args: { names: ['ann'], loud: true },
  });
  assert.equal(greet.name, 'demo.greet');
  assert.deepEqual(greet.positional, ['names']);
  assert.equal(greet.args.properties.times.alias, 'n');
  assert.deepEqual(greet.args.required, ['names']);

  // What the compiler refuses. Never run.
  const typed = () => {
    // @ts-expect-error names is required
    greet({});
    // @ts-expect-error times is a number
    greet({ names: [], times: '2' });
    // @ts-expect-error tone is one of the enum
    greet({ names: [], tone: 'cold' });
    // @ts-expect-error not an argument
    greet({ names: [], other: 1 });
    // @ts-expect-error path is required
    read();
  };
  assert.equal(typeof typed, 'function');

  const store = storeWith();
  const ran = store.dispatch(greet({ names: ['ann', 'bob'] }));
  // The default of "times" is filled in for the handler.
  assert.equal(ran.ok && ran.output, 'hi ann bob');
  assert.equal(store.runLine('greet ann -l').ok && true, true);

  assert.throws(
    () =>
      defineCommand({
        name: 'demo.bad',
        summary: '',
        args: { a: arg.string().alias('a'), b: arg.string().alias('a') },
      }),
    /alias -a is used twice/
  );
  assert.throws(
    () =>
      defineCommand({
        name: 'demo.bad',
        summary: '',
        args: {
          a: arg.array(arg.string()).variadic(),
          b: arg.string().positional(),
        },
      }),
    /only the last positional/
  );
});

test('an async effect reads a host service and prints when it is done', async () => {
  const store = storeWith({ '/notes.md': '# notes' });
  const started = store.dispatch(read({ path: '/notes.md' }));
  assert.equal(started.ok, true);
  assert.ok(started.ok && started.pending);
  assert.equal(store.log().at(-1).command.name, 'pane.insert');
  const done = await store.run(read({ path: '/notes.md' }));
  assert.equal(done.ok && done.output, 'reading /notes.md\n# notes');
  if (started.ok) await started.pending;
  assert.deepEqual(
    store
      .log()
      .slice(-2)
      .map((entry) => [entry.command.name, entry.ok]),
    [
      ['demo.read', true],
      ['demo.read', true],
    ]
  );

  const failed = await store.run('read /missing');
  assert.equal(failed.ok, false);
  if (failed.ok === false) {
    assert.equal(failed.error.code, 'effect_failed');
    assert.equal(failed.error.message, 'No file /missing.');
  }

  // The rest of a script waits for the effect, and runs after it.
  const script = await store.run(
    'read /notes.md; greet ann; read /missing; up'
  );
  assert.equal(script.ok, false);
  const names = store.log().map((entry) => entry.command.name);
  assert.deepEqual(names.slice(-3), ['demo.read', 'demo.greet', 'demo.read']);
});

test('an effect is told when its result is no longer wanted', async () => {
  let seen: AbortSignal | null = null;
  const store = createWorkspaceStore({
    extensions: [demo],
    services: {
      files: {
        read: (_path, signal) =>
          new Promise((resolve) => {
            seen = signal;
            signal.addEventListener('abort', () => resolve('stopped'));
          }),
      },
    },
  });
  const controller = new AbortController();
  const running = store.run(read({ path: '/slow' }), {
    signal: controller.signal,
  });
  controller.abort();
  const result = await running;
  assert.equal(seen.aborted, true);
  assert.equal(result.ok && result.output, 'reading /slow\nstopped');
});

test('history and saves are services that commands and hosts share', () => {
  const store = storeWith();
  const services: WorkspaceServices = store.services;
  assert.equal(services.history.canUndo(), true);
  assert.equal(store.runLine('save mine').ok, true);
  assert.deepEqual(services.saves.list(), ['mine']);
  assert.deepEqual(services.saves.changes(), []);
  store.runLine('insert right editor --name c');
  assert.ok(services.saves.changes().includes('/c'));
  assert.equal(services.history.undo(), true);
  assert.equal(nodeAt(store.getSnapshot().graph, '/c'), undefined);
  assert.equal(store.runLine('redo').ok, true);
  assert.ok(nodeAt(store.getSnapshot().graph, '/c'));
  const none = store.runLine('load nope');
  assert.equal(none.ok === false && none.error.code, 'not_found');
});

test('a change to one pane keeps every other node the same object', () => {
  const store = storeWith();
  store.runLine('group /b --name box');
  store.runLine('insert right editor --name c');
  const before = store.getSnapshot();
  const a = nodeAt(before.graph, '/a');
  const box = nodeAt(before.graph, '/box');
  const inner = nodeAt(before.graph, '/box/b');

  // A change to what is shown: the panes are untouched.
  assert.equal(store.runLine('focus /a').ok, true);
  const focused = store.getSnapshot();
  assert.notEqual(focused, before);
  assert.equal(nodeAt(focused.graph, '/a'), a);
  assert.equal(nodeAt(focused.graph, '/box'), box);
  assert.equal(focused.graph.edges, before.graph.edges);

  // A change to one pane: its siblings and their children are untouched.
  assert.equal(store.runLine('set title Hello --target /c').ok, true);
  const titled = store.getSnapshot();
  assert.notEqual(nodeAt(titled.graph, '/c'), nodeAt(focused.graph, '/c'));
  assert.equal(nodeAt(titled.graph, '/a'), a);
  assert.equal(nodeAt(titled.graph, '/box'), box);
  assert.equal(nodeAt(titled.graph, '/box/b'), inner);
  assert.equal(titled.view, focused.view);

  // A change inside a group: the path to it is new, the rest is not.
  assert.equal(store.runLine('set title In --target /box/b').ok, true);
  const nested = store.getSnapshot();
  assert.notEqual(nodeAt(nested.graph, '/box'), box);
  assert.notEqual(nodeAt(nested.graph, '/box/b'), inner);
  assert.equal(nodeAt(nested.graph, '/a'), a);
  assert.equal(nodeAt(nested.graph, '/c'), nodeAt(titled.graph, '/c'));

  // A command that changes nothing gives the same state: nothing renders.
  let calls = 0;
  const stop = store.subscribe(() => (calls += 1));
  assert.equal(store.runLine('focus /a').ok, true);
  assert.equal(store.runLine('panes').ok, true);
  assert.equal(store.getSnapshot(), nested);
  stop();
  // Listeners still hear of the new log lines.
  assert.equal(calls, 2);

  const same = setContext(nested, '/a', {});
  assert.equal(nodeAt(same.graph, '/c'), nodeAt(nested.graph, '/c'));
});

test('a hook renders again only when what it selected changed', async () => {
  const store = storeWith();
  const renders = { focus: 0, cwd: 0, list: 0, history: 0 };
  let split: ReturnType<typeof useCommand<(typeof greet)['__shape']>>;
  let undo: () => unknown;

  function Focus() {
    renders.focus += 1;
    return createElement(
      'p',
      null,
      useWorkspace((s) => s.view.focus)
    );
  }
  function Cwd() {
    renders.cwd += 1;
    return createElement('p', null, usePaneContext('cwd') ?? 'none');
  }
  function List() {
    renders.list += 1;
    const names = useWorkspace(
      (s) => allPanes(s.graph).map((pane) => pane.name),
      shallowEqual
    );
    split = useCommand(greet);
    return createElement('p', null, names.join(','));
  }
  function History() {
    renders.history += 1;
    const history = useHistory();
    undo = history.undo;
    return createElement('p', null, String(history.canUndo));
  }
  const a = allPanes(store.getSnapshot().graph).find((p) => p.name === 'a');
  let root: ReturnType<typeof create>;
  await act(async () => {
    root = create(
      createElement(
        WorkspaceProvider,
        { store },
        createElement(Focus),
        createElement(PaneProvider, { id: a.id }, createElement(Cwd)),
        createElement(List),
        createElement(History)
      )
    );
  });
  assert.deepEqual(renders, { focus: 1, cwd: 1, list: 1, history: 1 });

  await act(async () => void store.runLine('focus /a'));
  assert.deepEqual(renders, { focus: 2, cwd: 1, list: 1, history: 1 });

  await act(async () => void store.runLine('set cwd /src --target /a'));
  assert.deepEqual(renders, { focus: 2, cwd: 2, list: 1, history: 1 });

  // A command that only prints renders nothing.
  await act(async () => void split({ names: ['ann'] }));
  assert.deepEqual(renders, { focus: 2, cwd: 2, list: 1, history: 1 });

  await act(async () => void store.runLine('insert right editor --name c'));
  assert.equal(renders.list, 2);
  assert.equal(renders.cwd, 2);

  await act(async () => void undo());
  assert.equal(nodeAt(store.getSnapshot().graph, '/c'), undefined);
  assert.equal(renders.list, 3);
  await act(async () => root.unmount());
});

test('useCommandEffect says when a command is pending and how it ended', async () => {
  const store = storeWith({ '/notes.md': '# notes' });
  let seen: ReturnType<typeof useCommandEffect<(typeof read)['__shape']>>;
  function Reader(): null {
    seen = useCommandEffect(read);
    return null;
  }
  let root: ReturnType<typeof create>;
  await act(async () => {
    root = create(
      createElement(WorkspaceProvider, { store }, createElement(Reader))
    );
  });
  assert.equal(seen.pending, false);
  let running: Promise<unknown>;
  await act(async () => {
    running = seen.run({ path: '/notes.md' });
  });
  await act(async () => void (await running));
  assert.equal(seen.pending, false);
  assert.equal(
    seen.result.ok && seen.result.output,
    'reading /notes.md\n# notes'
  );
  await act(async () => void (await seen.run({ path: '/missing' })));
  assert.equal(seen.error.message, 'No file /missing.');
  await act(async () => root.unmount());
});

test('bind reads a bare address in the group on screen', () => {
  const store = storeWith();
  store.runLine('group /b --name box; enter /box');
  const [statement] = parseScript('focus b').statements;
  const bound = bind(statement, store.getSnapshot(), store.registry);
  assert.deepEqual(bound.ok && bound.command, {
    name: 'pane.focus',
    args: { target: '/box/b' },
  });
});

test('only the value of --key="a value" is quoted: it is still a flag', () => {
  const store = storeWith();
  const parsed = parseLine(
    'save --name="My layout"',
    store.getSnapshot(),
    store.registry
  );
  assert.deepEqual(parsed.ok && parsed.command.args, { name: 'My layout' });
  const quoted = parseLine(
    'save "--name=x"',
    store.getSnapshot(),
    store.registry
  );
  assert.deepEqual(quoted.ok && quoted.command.args, { name: '--name=x' });
});

test('a script that moves the focus acts on the pane it focused', () => {
  const store = storeWith();
  store.runLine('insert down terminal --name term');
  // Typed in the terminal: "close" closes /a, which the script focused.
  const ran = store.runLine('focus /a; close', { focus: '/term' });
  assert.equal(ran.ok, true);
  assert.equal(nodeAt(store.getSnapshot().graph, '/a'), undefined);
  assert.ok(nodeAt(store.getSnapshot().graph, '/term'));
  // With no focus command, each statement acts on the pane it was typed in.
  store.runLine('focus /b');
  assert.equal(store.runLine('panes; close', { focus: '/term' }).ok, true);
  assert.equal(nodeAt(store.getSnapshot().graph, '/term'), undefined);
  assert.ok(nodeAt(store.getSnapshot().graph, '/b'));
});

test('a script that fails still gives what it printed before', () => {
  const store = storeWith();
  const failed = store.runLine('greet ann; focus /nope');
  assert.equal(failed.ok, false);
  assert.equal(failed.ok === false && failed.output, 'hi ann');
});

test('completion knows short flags and --key=value', () => {
  const store = storeWith();
  const state = store.getSnapshot();
  const values = (line: string) =>
    complete(line, state, store.registry).map((item) => item.value);
  assert.deepEqual(values('greet ann --tone w'), ['warm']);
  assert.deepEqual(values('open -s le'), ['left']);
  // A flag with its value inline is done: the next word is not its value.
  assert.deepEqual(values('insert --name=x le'), ['left']);
  assert.ok(!values('greet ann -n 2 --').includes('--times'));
});
