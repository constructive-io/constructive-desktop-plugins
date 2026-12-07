import type { Command } from '@constructive-desktop/plugin-workspace/kit';

// Scene files replace one pane; a workspace file restores every pane and its view.
export async function fileCommand(
  file: Pick<File, 'name' | 'text'>,
  target: string
): Promise<Command> {
  const text = await file.text();
  if (/\.vim3d$/i.test(file.name))
    return { name: 'vim3d.source', args: { text, target } };
  const graph = JSON.parse(text);
  return graph.context === 'vim3d'
    ? { name: 'vim3d.import', args: { graph, target } }
    : { name: 'vim3d.restore', args: { graph } };
}
