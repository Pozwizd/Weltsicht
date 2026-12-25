import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REDACTED, isSecretKey, sanitizeSecretTree } from '../shared/secrets.js';
import { sanitizeSecrets } from '../shared/pack.js';
import { emptyWorldview, sanitizeWorldviewForExport } from '../shared/worldview.js';

const HF = 'hf_' + 'a'.repeat(30);
const GSK = 'gsk_' + 'b'.repeat(30);
const WL = 'wl_' + 'c'.repeat(30);

test('shared secrets: worldview mode replaces secret fields with [REDACTED] and knows hf_, gsk_ and wl_ keys', () => {
  const input = {
    apiKey: 'plain-value',
    note: `tokens ${HF} ${GSK} ${WL}`,
    nested: { keep: 'ordinary text' },
  };
  const { value, redactions } = sanitizeSecretTree(input, { secretFields: 'redact' });
  assert.equal(value.apiKey, REDACTED);
  assert.doesNotMatch(value.note, /hf_a|gsk_b|wl_c/);
  assert.equal(value.nested.keep, 'ordinary text');
  assert.ok(redactions >= 4);
});

test('shared secrets: pack mode removes secret fields instead of replacing them', () => {
  const input = { apiKey: 'plain-value', note: `hf ${HF}`, keep: 'x' };
  const shared = sanitizeSecretTree(input, { secretFields: 'remove' });
  assert.equal('apiKey' in shared.value, false);
  assert.doesNotMatch(shared.value.note, /hf_a/);
  assert.deepEqual(sanitizeSecrets(input).value, shared.value);
});

test('shared secrets: worldview export redacts hf_, gsk_ and wl_ tokens and keeps [REDACTED] fields', () => {
  const view = emptyWorldview('en');
  view.identity.canon = `Use ${HF}, ${GSK} and ${WL} carefully.`;
  const { worldview, redacted } = sanitizeWorldviewForExport(view);
  assert.doesNotMatch(worldview.identity.canon, /hf_a|gsk_b|wl_c/);
  assert.match(worldview.identity.canon, /\[REDACTED\]/);
  assert.equal(redacted, 3);
});

test('shared secrets: key detection covers both previous rule sets', () => {
  for (const key of [
    'apiKey',
    'api_key',
    'secret',
    'password',
    'privateKey',
    'bot_token',
    'headers',
    'token',
  ])
    assert.equal(isSecretKey(key), true, key);
  assert.equal(isSecretKey('title'), false);
});
