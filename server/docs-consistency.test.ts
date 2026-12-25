import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { NODE_DEFINITIONS } from '../shared/workflow.js';

async function text(path: string) {
  return readFile(new URL(`../${path}`, import.meta.url), 'utf8');
}

async function templateCount() {
  const source = await text('shared/workflow.ts');
  const block = source.match(/export type TemplateKind =([\s\S]*?);/)?.[1] ?? '';
  return [...block.matchAll(/'([a-z0-9_]+)'/g)].length;
}

function numbers(source: string, pattern: RegExp): number[] {
  return [...source.matchAll(pattern)].map((match) => Number(match[1]));
}

test('README node and template counts match the registry and the template list', async () => {
  const nodes = NODE_DEFINITIONS.length;
  const templates = await templateCount();
  assert.equal(nodes, 20);
  assert.equal(templates, 13);

  const ru = await text('README.md');
  const en = await text('README.en.md');

  const ruNodes = numbers(ru, /(\d+)\s+тип(?:ов|а)?\s+узл/g);
  const enNodes = numbers(en, /(\d+)\s+node types/g);
  const ruTemplates = [
    ...numbers(ru, /\*\*(\d+)\s+шаблон(?:ов|а)?\*\*/g),
    ...numbers(ru, /(\d+)\s+(?:готов(?:ых|ые)\s+)?шаблон/g),
  ];
  const enTemplates = numbers(en, /(\d+)\s+(?:ready-to-run\s+)?templates/g);

  assert.ok(ruNodes.length > 0, 'README.md does not state the node type count');
  assert.ok(enNodes.length > 0, 'README.en.md does not state the node type count');
  assert.ok(ruTemplates.length > 0, 'README.md does not state the template count');
  assert.ok(enTemplates.length > 0, 'README.en.md does not state the template count');

  for (const value of ruNodes) assert.equal(value, nodes, 'README.md node count');
  for (const value of enNodes) assert.equal(value, nodes, 'README.en.md node count');
  for (const value of ruTemplates) assert.equal(value, templates, 'README.md template count');
  for (const value of enTemplates) assert.equal(value, templates, 'README.en.md template count');
});
