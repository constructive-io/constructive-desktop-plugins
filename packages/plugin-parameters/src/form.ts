import {
  type ParamDefinition,
  paramsLayout,
  paramsSchema,
} from '@constructive-desktop/plugin-workspace/kit';
import type { UIDocument, UINode } from 'blocks-schema';
import { type JSONSchema, schemaToDocument } from 'json-schema-to-blocks';

// A parameter window as a Blocks document, made from the definitions of the
// parameters alone: nobody writes the form. The definitions become a JSON
// Schema, the schema becomes fields, and the fields are put in the sections
// and rows the definitions ask for. Two fields that share a row are the
// columns of a Grid.
export function paramsDocument(
  title: string,
  definitions: readonly ParamDefinition[]
): UIDocument {
  const schema = paramsSchema(definitions);
  // The schema says what each value is; which control shows it is ours to
  // say: a number with both ends of its range is a slider, and what is not
  // a number, text or a switch is edited as JSON.
  for (const [index, def] of definitions.entries()) {
    const field = schema.properties[def.name];
    const ranged =
      (field.type === 'number' || field.type === 'integer') &&
      field.minimum !== undefined &&
      field.maximum !== undefined;
    const plain = ['number', 'integer', 'string', 'boolean'].includes(
      field.type
    );
    if (!plain) delete field.type;
    field.title ??= def.name;
    field['x-ui'] = {
      label: def.label ?? def.name,
      order: index,
      ...(ranged ? { widget: 'Slider' } : {}),
      ...(plain ? {} : { widget: 'JsonEditor' }),
      ...field['x-ui'],
    };
  }
  const document = schemaToDocument({ ...schema, title } as JSONSchema, {
    id: `parameters:${title}`,
  });
  const form = document.page.children?.find((node) => node.type === 'Form');
  // A parameter window is compact: one line of text, and a menu for options.
  const compact: Record<string, string> = {
    Textarea: 'Input',
    RadioGroup: 'Select',
  };
  const fields = new Map(
    (form?.children ?? []).map((node) => [
      String(node.props?.name),
      { ...node, type: compact[node.type] ?? node.type } as UINode,
    ])
  );
  const sections = paramsLayout(definitions).sections.map(
    (section, index): UINode => ({
      type: 'Section',
      key: `section-${index}`,
      props: section.title ? { title: section.title } : {},
      children: section.rows.map((row, at): UINode => {
        const nodes = row.flatMap((name): UINode[] => {
          const field = fields.get(name);
          return field ? [field] : [];
        });
        return nodes.length === 1
          ? nodes[0]
          : {
              type: 'Grid',
              key: `section-${index}-row-${at}`,
              props: { columns: nodes.length },
              children: nodes.map((node) => ({
                type: 'GridColumn',
                key: `${node.key}-column`,
                props: {},
                children: [node],
              })),
            };
      }),
    })
  );
  return {
    ...document,
    page: {
      ...document.page,
      children: [
        { type: 'Form', key: 'form', props: {}, ...form, children: sections },
      ],
    },
  };
}
