import { nomBForwardCandidateSha, nomBForwardReleaseId, touchesNomBForwardStage } from './outlook-nom-b-forward-stage-pin.mjs';
import { digest, requireCondition } from './contract.mjs';
import { DISPUTE_ROUTING_RELEASE_ID } from './dispute-handoff-release-scope.mjs';

const recipientDigest = 'e043e905fda7e5231232e92b72bea9162cafbdd6ca727eb7a83edfc9e879a705';
const financeKey = 'FCOS_DISPUTE_FINANCE_TO';
const tradingKey = 'FCOS_DISPUTE_TRADING_CC';
const proofKey = 'fcosRapidDisputeRecipientDigest';
const errorCode = 'DISPUTE_RECIPIENT_CONFIGURATION_UNVERIFIED';

export function parseBoundDisputeRecipients(raw, expectedDigest) {
  requireCondition(typeof raw === 'string' && raw.length <= 1024, errorCode);
  let configuration;
  try { configuration = JSON.parse(raw); }
  catch { throw new Error(errorCode); }
  requireCondition(configuration && Object.keys(configuration).sort().join(',') === [financeKey, tradingKey].join(',')
    && typeof configuration[financeKey] === 'string' && typeof configuration[tradingKey] === 'string', errorCode);
  const finance = configuration[financeKey].split(',');
  const trading = configuration[tradingKey].split(',');
  const recipients = [...finance, ...trading];
  requireCondition(finance.length === 2 && trading.length === 1 && new Set(recipients).size === 3
    && recipients.every(address => /^[a-z0-9._-]+@cosulich\.com\.hk$/.test(address))
    && digest(configuration) === expectedDigest, errorCode);
  return configuration;
}

function usesDisputeRecipientBinding(manifest) {
  if (touchesNomBForwardStage(manifest)) {
    requireCondition(manifest.releaseId === nomBForwardReleaseId && manifest.candidate?.sha === nomBForwardCandidateSha, errorCode);
    return true;
  }
  return manifest?.releaseId === DISPUTE_ROUTING_RELEASE_ID;
}

export function disputeRecipientDeploymentArgs(manifest, env) {
  if (!usesDisputeRecipientBinding(manifest)) return [];
  const settings = parseBoundDisputeRecipients(env.FCOS_RAPID_DISPUTE_RECIPIENTS_JSON, recipientDigest);
  return ['--env', financeKey + '=' + settings[financeKey], '--env', tradingKey + '=' + settings[tradingKey],
    '--meta', proofKey + '=' + recipientDigest];
}

export function assertDisputeRecipientDeployment(manifest, deployment) {
  if (!usesDisputeRecipientBinding(manifest) || deployment.meta?.githubCommitSha !== manifest.candidate.sha
    || deployment.readyState !== 'READY') return;
  requireCondition(deployment.meta[proofKey] === recipientDigest && Array.isArray(deployment.env)
    && [financeKey, tradingKey].every(key => deployment.env.includes(key)), 'DISPUTE_RECIPIENT_DEPLOYMENT_MISMATCH');
}

