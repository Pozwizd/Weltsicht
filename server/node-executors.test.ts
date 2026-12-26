import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeNode, isAttachmentNode, type Artifact } from '../shared/workflow.js';
import { NODE_DEFINITIONS } from '../shared/node-registry.js';
import { executorFor, executeSimpleNode } from './services/node-executors.js';

test('each flow node has an executor; attachment nodes never run independently', () => {
  for (const { type } of NODE_DEFINITIONS)
    assert.equal(Boolean(executorFor(type)), !isAttachmentNode(type), type);
});

test('simple executors share value semantics; legacy checkpoints without ports keep pass-through behavior', () => {
  const values = Object.freeze({ input: 'Q', previous: 'A', context: 'C' });
  const transform = makeNode('transform', 0, 0);
  transform.config.text = '{{context}}: {{previous}}';
  assert.equal(executeSimpleNode(transform, values, []).output, 'C: A');
  assert.equal(executeSimpleNode(transform, values).output, 'A');
  const collect = makeNode('collect', 0, 0);
  const items = ['one', 'two'].map(
    (sourceLabel, i): Artifact => ({
      id: sourceLabel,
      sourceLabel,
      sourceNodeId: sourceLabel,
      text: String(i),
      kind: 'text',
      context: '',
      items: [],
    }),
  );
  assert.equal(executeSimpleNode(collect, values, items).output, '### one\n0\n\n### two\n1');
  assert.equal(executeSimpleNode(collect, values).output, 'A');
  const context = makeNode('context', 0, 0);
  context.config.text = '{{input}}';
  assert.deepEqual(executeSimpleNode(context, values), { context: 'C\n\nQ', output: 'A', branch: 'default' });
});
