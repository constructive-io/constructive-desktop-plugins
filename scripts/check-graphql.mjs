import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../packages/', import.meta.url));
const violations = [];
const approvedAdapters = new Set([
  'plugin-flows/src/graphql-adapter.ts',
  'plugin-platform-billing/src/graphql-adapter.ts',
  'plugin-storage/src/graphql-adapter.ts',
]);
const operation =
  /^\s*(?:(?:query|mutation|subscription)\b\s*(?:[_A-Za-z]\w*\b\s*)?(?:\(\s*\$|[{@])|fragment\s+[_A-Za-z]\w*\s+on\s+[_A-Za-z]|\{\s*[_A-Za-z]\w*\b\s*(?:[{(}@]|[_A-Za-z]))/;

function memberName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  if (ts.isElementAccessExpression(expression) && ts.isStringLiteral(expression.argumentExpression))
    return expression.argumentExpression.text;
}

// A "{name}" placeholder being searched for in text, as in replaceAll('{in}', value), is not a document.
function isPlaceholderSearch(node) {
  const call = node.parent;
  return (
    /^\{[_A-Za-z]\w*\}$/.test(node.text) && ts.isCallExpression(call) && call.arguments[0] === node &&
    ['replace', 'replaceAll'].includes(memberName(call.expression))
  );
}

function check(file) {
  const path = relative(root, file).split(sep).join('/');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const report = (node, message) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`packages/${path}:${line + 1}: ${message}`);
  };
  function visit(node) {
    if (
      (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) ||
        (ts.isStringLiteral(node) && !ts.isJsxAttribute(node.parent))) &&
      operation.test(node.text.replace(/#[^\n]*/g, '')) && !isPlaceholderSearch(node)
    ) report(node, 'Use the generated Constructive SDK instead of a handwritten GraphQL document.');
    if (ts.isTaggedTemplateExpression(node) && ['gql', 'graphql'].includes(memberName(node.tag)))
      report(node, 'Use the generated Constructive SDK instead of a GraphQL tag.');
    if (ts.isCallExpression(node) && memberName(node.expression) === 'graphql' && !approvedAdapters.has(path))
      report(node, 'Call the generated SDK; the approved adapter owns the host GraphQL transport.');
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function scan(dir, sources = false) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'dist', '__fixtures__', '__tests__'].includes(entry.name))
      scan(path, sources || entry.name === 'src');
    if (sources && entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(entry.name))
      check(path);
  }
}

scan(root);
if (violations.length) {
  console.error(violations.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Plugin GraphQL guard passed.');
}
