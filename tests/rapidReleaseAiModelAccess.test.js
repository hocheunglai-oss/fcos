import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAiModelAccessProof } from '../scripts/lib/rapid-release/ai-model-access-proof.mjs';

test('AI model proof requires all four models on the exact staged deployment', () => {
  const staged = { id: 'dpl_fixture' };
  const models = { 'gpt-6-luna': true, 'gpt-6.1-terra': true, 'gpt-6.2-sol': true, 'gpt-6.3-astra': true };
  const proof = { deploymentId: staged.id, models };
  assert.doesNotThrow(() => assertAiModelAccessProof(proof, staged));
  for (const invalid of [
    null,
    { ...proof, deploymentId: 'dpl_previous' },
    { ...proof, models: { ...models, 'gpt-6.3-astra': false } },
    { ...proof, models: { ...models, unreviewed: true } },
  ]) assert.throws(() => assertAiModelAccessProof(invalid, staged), { code: 'SMOKE_AI_MODEL_ACCESS_UNVERIFIED' });
});
