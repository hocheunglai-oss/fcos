import { digest, requireCondition as check } from './contract.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';
import { createNomBRevisionDeveeNative } from './outlook-nom-b-revision-devee-native.mjs';
import { withNomBRevisionDeveeOwner } from './outlook-nom-b-revision-devee-owner.mjs';
import { advanceNomBRevisionDeveeRehearsal } from './outlook-nom-b-revision-devee-rehearsal.mjs';
import { createNomBRevisionPilot } from './outlook-nom-b-revision-pilot.mjs';
import { createDeveeRollbackNative } from './outlook-devee-rollback-native.mjs';
import { createRollbackFixtureOperations } from './outlook-devee-rollback-operations.mjs';
import { runTimedDeveeRehearsal } from './outlook-devee-timed-rehearsal.mjs';
import { nomBRevisionDeveePlanHash as planHash } from './outlook-nom-b-revision-devee-metadata.mjs';

const repo = '/repos/hocheunglai-oss/fcos';

export async function runNomBRevisionDevee({ env, cwd, github, installArchive, restoreArchive, pins,
  authenticateSandbox, connectExclusiveHost, operator = false, mode = 'rehearse', now = Date.now, progress }) {
  check(['rehearse','cleanup'].includes(mode) && typeof authenticateSandbox === 'function' && typeof connectExclusiveHost === 'function'
    && Buffer.isBuffer(installArchive) && digest(installArchive) === scope.wrapperInstallArchive
    && Buffer.isBuffer(restoreArchive) && digest(restoreArchive) === scope.restoreArchive,
  'NOM_B_REVISION_DEVEE_EXECUTION_INPUT_REFUSED');
  return withNomBRevisionDeveeOwner({ env,cwd,github,operator,async execute({owner,journal}) {
    const sandbox = await authenticateSandbox();
    check(typeof sandbox?.command === 'string' && sandbox.env, 'NOM_B_REVISION_DEVEE_EXECUTION_INPUT_REFUSED');
    const provider = createNomBRevisionDeveeNative({ command:sandbox.command,cwd,env:sandbox.env });
    const legacyNative = createDeveeRollbackNative({ cwd,env:sandbox.env,command:sandbox.command,planHash });
    const host = await connectExclusiveHost({owner,journal,planHash});
    let preparationDeadline;
    const fixture = createRollbackFixtureOperations({
      native:legacyNative, journal, planHash, assertOwner:owner.assertExclusive, now, freshFixture:true,
      applicationSha:scope.applicationSha,
      async beforePreparationWrite() {
        check(now() < preparationDeadline,'NOM_B_REVISION_DEVEE_PREPARATION_EXPIRED');
        const state = await host.readActive();
        check(state?.nativeScopeVerified === true && state.expiresAt - now() >= 300_000,
          'NOM_B_REVISION_DEVEE_HOST_LEASE_INSUFFICIENT');
      },
    });
    const pilot = createNomBRevisionPilot({journal,fixture,host,pins,now});
    function readAdmission() {
      return github.read(repo + '/deployments/' + scope.closureReceipt).then(closure => ({
        target:provider.verifyTarget(), applicationSha:scope.applicationSha, salesforceSha:scope.salesforceSha,
        handoverReceipt:scope.handoverReceipt, closure, installed:provider.readClassDigests(),
        install:provider.readReport(scope.installValidation), combinedInstall:provider.readReport(scope.wrapperValidation),
        baselineRestore:provider.readReport(scope.preimagesValidation), installArchive, now:now(),
      }));
    }
    return runTimedDeveeRehearsal({
      now, progress, initialMode:mode,
      async preflight({prepareDeadline}) {
        preparationDeadline = prepareDeadline;
        await owner.assertFilingOff();
        if (mode === 'rehearse') {
          check((await pilot.readPreparedCapture({planHash}))?.expiresAt - now() >= 300_000,
            'NOM_B_REVISION_FRESH_SIGNED_CAPTURE_REQUIRED');
        }

      },
      async advance(mode) {
        const step = await advanceNomBRevisionDeveeRehearsal({
          mode,owner,journal,provider,pilot,readAdmission,restoreArchive,now,
        });
        if (step.state === 'verified') return { ...step,state:'complete', liveJwtVerified:true, cleanupVerified:true };
        if (['cleanup_verified_without_signed_acceptance','no_install_to_clean'].includes(step.state)) {
          return { ...step,state:'complete',liveJwtVerified:false,cleanupVerified:true };
        }
        if (step.state === 'cleanup_pending') return {...step,state:'reconcile_fixture_cleanup'};
        return step;
      },
    });
  }});
}
