import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

test('HTTP and runtime entry points, routes and services keep functions under the 200-line limit', () => {
  const root = new URL('./', import.meta.url);
  const offenders: string[] = [];
  function check(file: string) {
    const source = ts.createSourceFile(
      file,
      readFileSync(new URL(file, root), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node: ts.Node) {
      if (ts.isFunctionLike(node)) {
        const first = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const last = source.getLineAndCharacterOfPosition(node.end).line + 1;
        if (last - first + 1 > 200) offenders.push(`${file}:${first} (${last - first + 1})`);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  for (const file of ['runtime.ts', 'http.ts']) check(file);
  for (const dir of ['routes', 'services']) {
    for (const file of readdirSync(new URL(`${dir}/`, root), { recursive: true, encoding: 'utf8' })) {
      if (file.endsWith('.ts')) check(`${dir}/${file}`);
    }
  }
  assert.deepEqual(offenders, []);
});
