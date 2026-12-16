import { requireCondition } from './contract.mjs';

const expected = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra'];

export function assertAiModelAccessProof(proof, staged) {
  requireCondition(proof?.deploymentId === staged.id
    && proof.models && Object.keys(proof.models).length === expected.length
    && expected.every(id => Object.hasOwn(proof.models, id) && proof.models[id] === true),
  'SMOKE_AI_MODEL_ACCESS_UNVERIFIED');
}
