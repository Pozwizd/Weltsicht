import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { COLORS } from '../shared/workflow.js';

test('workspace styles use palette variables and refer to the shared node colors', () => {
  const css = ['styles', 'thinking']
    .map((name) => readFileSync(new URL(`../src/${name}.css`, import.meta.url), 'utf8'))
    .join('\n');
  const declarations = new Set(Array.from(css.matchAll(/(--[\w-]+)\s*:/g), (match) => match[1]));
  declarations.add('--swatch'); // Bound on each color picker button.
  for (const color of COLORS) {
    for (const key of [color.id, `${color.id}-fill`]) {
      const variable = `--shape-${key}`;
      assert.ok(css.includes(`var(${variable})`), variable);
      declarations.add(variable);
    }
  }
  const rules = css.replace(/:root\s*\{[^}]*\}/g, '');
  assert.equal(rules.match(/#[a-f\d]{3,8}\b/gi)?.length ?? 0, 0);
  for (const [, name] of css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(declarations.has(name), name);
});
