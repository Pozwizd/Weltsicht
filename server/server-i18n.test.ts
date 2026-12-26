import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { runWithLocale, tr } from './locale.js';
import { handlePublishedMcpRequest } from './published-mcp.js';

const CYRILLIC = /\p{Script=Cyrillic}/u;

// Distinct numbers work for both text captures and numeric limits, without evaluating server code.
function placeholder(index: number): string {
  return String(91001 + index);
}

function sample(node: ts.Node): string {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isTemplateExpression(node)) return '';
  return node.head.text + node.templateSpans.map((span, i) => placeholder(i) + span.literal.text).join('');
}

function property(object: ts.Node, key: string): ts.Expression | undefined {
  if (!ts.isObjectLiteralExpression(object)) return undefined;
  for (const item of object.properties) {
    if (ts.isPropertyAssignment(item) && item.name.getText() === key) return item.initializer;
  }
  return undefined;
}

// Some server text has its own English counterpart instead of a catalog entry.
function inlineEnglish(node: ts.Node): ts.Node | undefined {
  const parent = node.parent;
  if (
    ts.isConditionalExpression(parent) &&
    parent.whenFalse === node &&
    /===\s*['"]en['"]$/.test(parent.condition.getText())
  ) {
    return parent.whenTrue;
  }
  if (ts.isCallExpression(parent) && parent.expression.getText() === 'say' && parent.arguments[0] === node) {
    return parent.arguments[1];
  }
  const source = node.getSourceFile();
  if (
    ts.isArrayLiteralExpression(parent) &&
    parent.elements[0] === node &&
    basename(source.fileName) === 'packs-builtin.ts'
  ) {
    return parent.elements[1];
  }
  if (ts.isPropertyAssignment(parent)) {
    const locale = parent.parent.parent;
    if (ts.isPropertyAssignment(locale) && locale.name.getText() === 'ru') {
      const en = property(locale.parent, 'en');
      if (en) return property(en, parent.name.getText());
    }
  }
  if (ts.isVariableDeclaration(parent)) {
    const counterpart = `${parent.name.getText()}_EN`;
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.name.getText() === counterpart) return declaration.initializer;
      }
    }
  }
  return undefined;
}

test('i18n: server messages and interpolated templates have English translations', async () => {
  const files = await readdir(import.meta.dirname, { recursive: true });
  const failures: string[] = [];
  let messages = 0;
  let templates = 0;
  for (const file of files.sort()) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const text = await readFile(join(import.meta.dirname, file), 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node): void {
      const ru = sample(node);
      if (CYRILLIC.test(ru)) {
        // Diagnostic logs and substrings used to classify errors are not displayed to users.
        if (
          ts.isCallExpression(node.parent) &&
          ['console.error', 'lower.includes'].includes(node.parent.expression.getText())
        ) {
          return;
        }
        const inline = inlineEnglish(node);
        const en = inline ? sample(inline) : tr(ru, 'en');
        messages++;
        const missingSlot =
          ts.isTemplateExpression(node) && node.templateSpans.some((_, i) => !en.includes(placeholder(i)));
        if (ts.isTemplateExpression(node)) templates++;
        if (!en.trim() || CYRILLIC.test(en) || missingSlot) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          failures.push(`${file}:${line + 1}: ${ru} → ${en}`);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.ok(messages > templates && templates > 0, 'Expected both literal and interpolated server messages');
  assert.deepEqual(failures, []);
});

test('i18n: MCP returns localized fallback text without translating workflow output', async () => {
  const ep = { slug: 'agent', title: 'Agent', requireAuth: false, pinnedRevision: null };
  for (const [status, skipped, output, expected] of [
    ['completed', false, '', '(empty result)'],
    ['completed', false, 'Результат', 'Результат'],
    ['failed', false, '', 'Published workflow ended with status failed.'],
    ['completed', true, '', 'Event filtered out by webhook trigger.'],
  ] as const) {
    const response = await runWithLocale('en', () =>
      handlePublishedMcpRequest(
        {
          slug: ep.slug,
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: ep.slug, arguments: { input: 'test' } },
          },
        },
        {
          authorizeSingle: async () => ep,
          listAccessible: async () => [ep],
          invoke: async () => ({
            statusCode: 200,
            body: {
              slug: ep.slug,
              workflowId: 'test',
              revision: 1,
              runId: 'run',
              steps: [],
              status,
              skipped,
              output,
            },
          }),
        },
      ),
    );
    assert.equal(response.kind, 'json');
    assert.deepEqual(response.body['result'], {
      content: [{ type: 'text', text: expected }],
      isError: status === 'failed',
    });
  }
});

test('i18n: schedule validation translates interpolated hour labels', () => {
  assert.equal(
    tr('Начальный час окна должен быть целым числом от 0 до 23.', 'en'),
    'Window start hour must be an integer between 0 and 23.',
  );
  assert.equal(
    tr('Конечный час окна должен быть целым числом от 0 до 23.', 'en'),
    'Window end hour must be an integer between 0 and 23.',
  );
});
