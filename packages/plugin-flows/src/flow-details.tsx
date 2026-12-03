import { Button } from '@constructive-io/ui/button';
import type { Graph, Node } from '@fbp/types';

import { edgeKey } from './graph-model';

export function FlowDetails({
  graph,
  node,
  onDeleteEdge,
}: {
  graph: Graph;
  node: Node | undefined;
  onDeleteEdge: (key: string) => void;
}) {
  const edges = node
    ? graph.edges.filter((edge) => edge.src.node === node.name || edge.dst.node === node.name)
    : [];
  return (
    <aside className='max-h-44 overflow-auto border-t border-border p-3 text-xs @2xl:max-h-none @2xl:w-52 @2xl:shrink-0 @2xl:border-l @2xl:border-t-0'>
      {node ? (
        <>
          <h2 className='break-words text-sm font-medium'>{node.name}</h2>
          <p className='break-words text-muted-foreground'>{node.type}</p>
          <h3 className='mt-3 font-medium'>Properties</h3>
          {node.props?.length ? (
            <dl className='mt-1 space-y-1'>
              {node.props.map((prop) => (
                <div key={prop.name}>
                  <dt className='text-muted-foreground'>{prop.name}</dt>
                  <dd className='whitespace-pre-wrap break-all font-mono'>
                    {JSON.stringify(prop.value) ?? 'Not set'}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className='text-muted-foreground'>No properties</p>
          )}
          <h3 className='mt-3 font-medium'>Connections</h3>
          {edges.length ? (
            <ul className='mt-1 space-y-1'>
              {edges.map((edge) => {
                const key = edgeKey(edge);
                const label = `${edge.src.node}.${edge.src.port} → ${edge.dst.node}.${edge.dst.port}`;
                return (
                  <li key={key} className='flex items-center gap-1'>
                    <span className='min-w-0 flex-1 break-words'>{label}</span>
                    <Button
                      variant='ghost'
                      size='sm'
                      onClick={() => onDeleteEdge(key)}
                      aria-label={`Delete ${label}`}
                    >
                      Delete
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className='text-muted-foreground'>No connections</p>
          )}
        </>
      ) : (
        <p className='text-muted-foreground'>
          Select a node to see its properties and connections.
        </p>
      )}
    </aside>
  );
}
