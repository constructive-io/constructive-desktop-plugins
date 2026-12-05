import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, useState } from 'react';
import { act, create } from 'react-test-renderer';

import { PaneBoundary } from '../pane-boundary.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let broken = true;
function Throwing() {
  if (broken) throw new Error('billing exploded');
  return createElement('p', null, 'billing recovered');
}

function Counter() {
  const [count, setCount] = useState(0);
  return createElement(
    'button',
    { id: 'counter', onClick: () => setCount(count + 1) },
    `count ${count}`
  );
}

test('a pane that throws shows its error while the other panes keep working', async () => {
  broken = true;
  // React logs every caught render error; keep the test output readable.
  const error = console.error;
  console.error = () => {};
  let root: ReturnType<typeof create>;
  try {
    await act(async () => {
      root = create(
        createElement(
          'main',
          null,
          createElement(
            PaneBoundary,
            { title: 'Billing' },
            createElement(Throwing)
          ),
          createElement(
            PaneBoundary,
            { title: 'Counter' },
            createElement(Counter)
          )
        )
      );
    });
  } finally {
    console.error = error;
  }

  const alerts = root.root.findAllByProps({ role: 'alert' });
  assert.equal(alerts.length, 1);
  const text = JSON.stringify(root.toJSON());
  assert.match(text, /Billing hit an error\./);
  assert.match(text, /billing exploded/);

  // The neighbour rendered and still responds.
  const counter = root.root.findByProps({ id: 'counter' });
  assert.deepEqual(counter.children, ['count 0']);
  await act(async () => counter.props.onClick());
  assert.deepEqual(counter.children, ['count 1']);

  // "Try again" re-renders the failed pane once its cause is gone.
  broken = false;
  const retry = alerts[0].findByType('button');
  await act(async () => retry.props.onClick());
  assert.equal(root.root.findAllByProps({ role: 'alert' }).length, 0);
  assert.match(JSON.stringify(root.toJSON()), /billing recovered/);
  assert.deepEqual(counter.children, ['count 1']);
});
