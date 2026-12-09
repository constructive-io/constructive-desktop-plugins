// The terminal syntax, read into a tree. Nothing here knows the commands: a
// script is statements, a statement is words, and every part says where in
// the text it is, so an error or a completion can point at it.
//
//   script    := statement ((";" | NEWLINE) statement)*
//   statement := json-command | word*
//   word      := bare | 'single' | "double" (pieces may be joined: a"b c"d)
//   comment   := "#" at the start of a word, to the end of the line
//
// Pipes and "&&" are not part of it. They are refused by name, so a line
// that looks like a shell pipeline never runs as something else.

export type Span = { from: number; to: number };

export type Word = Span & {
  // The value, with quotes and escapes taken out.
  text: string;
  // Whether any part was quoted or escaped: such a word is never a flag,
  // unless only the value of --key="a value" is.
  quoted: boolean;
  // The text before the first quote or escape. Set only on a quoted word.
  lead?: string;
};

export type Statement = Span &
  (
    | { kind: 'command'; words: Word[] }
    // A canonical command written as JSON: {"name": "...", "args": {...}}.
    | { kind: 'json'; text: string }
  );

export type SyntaxIssue = Span & { message: string };

export type Script = {
  statements: Statement[];
  errors: SyntaxIssue[];
};

const RESERVED: Record<string, string> = {
  '|': 'Pipes are not supported.',
  '||': '"||" is not supported.',
  '&&': '"&&" is not supported. Use ";" between commands.',
  '&': 'Background commands are not supported.',
};

const isSpace = (char: string) => char === ' ' || char === '\t';
const isBreak = (char: string) =>
  char === ';' || char === '\n' || char === '\r';

// Reads a whole script. It never throws: text that is still being typed
// gives the statements read so far plus what is wrong with the rest.
export function parseScript(text: string): Script {
  const statements: Statement[] = [];
  const errors: SyntaxIssue[] = [];
  let at = 0;

  function json(from: number) {
    let depth = 0;
    let inString = false;
    for (; at < text.length; at += 1) {
      const char = text[at];
      if (inString) {
        if (char === '\\') at += 1;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}' && (depth -= 1) === 0) {
        at += 1;
        break;
      }
    }
    statements.push({
      kind: 'json',
      text: text.slice(from, at),
      from,
      to: at,
    });
    if (depth > 0 || inString)
      errors.push({ from, to: at, message: 'A JSON command is not closed.' });
  }

  function word(): Word {
    const from = at;
    let value = '';
    let quoted = false;
    let lead: string | undefined;
    while (at < text.length) {
      const char = text[at];
      if (isSpace(char) || isBreak(char)) break;
      if (char === '"' || char === "'") {
        lead ??= value;
        quoted = true;
        const open = at;
        at += 1;
        while (at < text.length && text[at] !== char) {
          if (char === '"' && text[at] === '\\' && at + 1 < text.length)
            at += 1;
          value += text[at];
          at += 1;
        }
        if (at >= text.length)
          errors.push({
            from: open,
            to: at,
            message: 'A quote is not closed.',
          });
        else at += 1;
      } else if (char === '\\' && at + 1 < text.length) {
        lead ??= value;
        quoted = true;
        value += text[at + 1];
        at += 2;
      } else {
        value += char;
        at += 1;
      }
    }
    return { text: value, quoted, ...(quoted ? { lead } : {}), from, to: at };
  }

  while (at < text.length) {
    while (at < text.length && (isSpace(text[at]) || isBreak(text[at])))
      at += 1;
    if (at >= text.length) break;
    const from = at;
    if (text[at] === '{') {
      json(from);
      continue;
    }
    const words: Word[] = [];
    while (at < text.length && !isBreak(text[at])) {
      if (isSpace(text[at])) at += 1;
      else if (text[at] === '#') {
        while (at < text.length && text[at] !== '\n') at += 1;
      } else {
        const next = word();
        const reserved =
          !next.quoted &&
          Object.hasOwn(RESERVED, next.text) &&
          RESERVED[next.text];
        if (reserved)
          errors.push({
            from: next.from,
            to: next.to,
            message: `${reserved} Quote it to pass it as text.`,
          });
        words.push(next);
      }
    }
    if (words.length)
      statements.push({ kind: 'command', words, from, to: words.at(-1).to });
  }
  return { statements, errors };
}

// The words of one line, as plain text. Null when a quote is not closed.
export function tokenize(line: string): string[] | null {
  const { statements, errors } = parseScript(line);
  if (errors.some((error) => error.message === 'A quote is not closed.'))
    return null;
  return statements.flatMap((statement) =>
    statement.kind === 'command'
      ? statement.words.map((w) => w.text)
      : [statement.text]
  );
}

// Writes a value so the parser reads it back as one word.
export function quote(value: string): string {
  return /^[\w./:@%+,=-]+$/.test(value) && !value.startsWith('-')
    ? value
    : `"${value.replace(/[\\"]/g, '\\$&')}"`;
}
