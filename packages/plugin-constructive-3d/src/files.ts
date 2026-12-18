import type { Command } from '@constructive-desktop/plugin-workspace/kit';

// Scene files replace one pane; a workspace file restores every pane and its view.
export async function fileCommand(
  file: Pick<File, 'name' | 'text'>,
  target: string
): Promise<Command> {
  const text = await file.text();
  if (/\.c3d$/i.test(file.name))
    return { name: 'c3d.source', args: { text, target } };
  const graph = JSON.parse(text);
  return graph.context === 'constructive-3d'
    ? { name: 'c3d.import', args: { graph, target } }
    : { name: 'c3d.restore', args: { graph } };
}
