import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchesNomBOAuthNativeProjection } from '../scripts/lib/salesforce-nom-b-oauth-native-projection.mjs';
import { assertNomBOAuthJournalPrefix, nomBOAuthOriginal } from '../scripts/lib/rapid-release/outlook-nom-b-oauth-journal-recovery.mjs';

import { nomBOAuthClosureRunName } from '../scripts/rapid-release-nom-b-oauth-devee-readback-closure.mjs';

const scope = {
  ...nomBOAuthOriginal,
  reviewedFingerprint: 'a'.repeat(64),
  convertedPackageSha256: 'b'.repeat(64),
};
function originalJournal() {
  const deployment = outcome => ({
    event: 'salesforce.checkpoint',
    data: {
      fingerprint: scope.reviewedFingerprint, stage: 'devee', operation: 'deployment', outcome,
      job: { id: scope.deploymentJob, validationId: scope.validationJob },
    },
  });
  const chain = [
    {
      event: 'release.prepared',
      data: { runId: scope.runId, controllerSha: scope.controllerSha, candidateSha: scope.candidateSha, fingerprint: scope.reviewedFingerprint },
    }, {}, {},
    {
      event: 'salesforce.checkpoint',
      data: { stage: 'devee', operation: 'validation', outcome: 'resolved',
        job: { id: scope.validationJob, packageSha256: scope.convertedPackageSha256 } },
    }, {},
    { ...deployment('pending'), recordHash: scope.tip },
  ].map((payload, index) => ({ id: scope.journalIds[index], payload }));
  return { chain, closure: { id: scope.pendingId + 1, payload: deployment('resolved') } };
}

describe('protected NOM B OAuth DEVEE recovery', () => {
  it('can verify the terminal original and requires its matching closure before adoption', () => {
    const { chain, closure } = originalJournal();
    assert.doesNotThrow(() => assertNomBOAuthJournalPrefix({ scope, chain }));
    assert.throws(() => assertNomBOAuthJournalPrefix({ scope, chain, requireClosure: true }));
    assert.doesNotThrow(() => assertNomBOAuthJournalPrefix({ scope, chain: [...chain, closure], requireClosure: true }));
  });

  it('refuses replaced jobs, changed source or tip, and any later DEVEE submission', () => {
    const { chain, closure } = originalJournal();
    assert.throws(() => assertNomBOAuthJournalPrefix({ scope, chain: [...chain, closure, closure], requireClosure: true }));
    assert.throws(() => assertNomBOAuthJournalPrefix({ scope: { ...scope, candidateSha: 'd'.repeat(40) }, chain }));
    const unknownJob = structuredClone(chain);
    unknownJob.at(-1).payload.data.job.id = scope.validationJob;
    assert.throws(() => assertNomBOAuthJournalPrefix({ scope, chain: unknownJob }));
    chain.at(-1).payload.recordHash = 'c'.repeat(64);
    assert.throws(() => assertNomBOAuthJournalPrefix({ scope, chain }));
  });
});

it('accepts the generated org binding only on the unchanged dedicated app', () => {
  const name = "externalClientApps/FCOS_NOM_B_Filing_Production.eca-meta.xml";
  const sourceXml = "<?xml version='1.0' encoding='utf-8'?>\n<ExternalClientApplication xmlns=\"http://soap.sforce.com/2006/04/metadata\">\n  <contactEmail>vincent@cosulich.com.hk</contactEmail>\n  <description>Dedicated FCOS NOM B Outlook pilot certificate login</description>\n  <distributionState>Local</distributionState>\n  <isProtected>false</isProtected>\n  <label>FCOS NOM B Filing Production</label>\n</ExternalClientApplication>";
  const orgId = '00D1m0000008kioEAA';
  const binding = '<orgScopedExternalApp>00D1m0000008kio:FCOS_NOM_B_Filing_Production</orgScopedExternalApp>';
  const actual = sourceXml.replace('</ExternalClientApplication>', '  ' + binding + '\n</ExternalClientApplication>');
  const check = (native, source = sourceXml) =>
    matchesNomBOAuthNativeProjection({ name, source: Buffer.from(source), native: Buffer.from(native), orgId });
  assert.equal(check(actual), true);
  assert.equal(check(actual.replace('00D1m0000008kio:', '00D2x000000Ei4o:')), false);
  assert.equal(check(actual.replace(binding, binding + binding)), false);
  assert.equal(check(actual.replace('<isProtected>false', '<isProtected>true')), false);
  assert.equal(check(actual.replace(binding, binding + '<consumerSecret>synthetic</consumerSecret>')), false);
  assert.equal(check(actual, sourceXml + '\n'), false);
});

it('uses the literal protected closure run name that GitHub publishes', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-nom-b-oauth-devee-readback-closure.yml', import.meta.url), 'utf8');
  assert.equal(/^run-name: (.+)$/mu.exec(workflow)?.[1], nomBOAuthClosureRunName);
});
