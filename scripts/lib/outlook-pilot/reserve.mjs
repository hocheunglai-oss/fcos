import { createHash } from 'node:crypto';
import { constants, openSync, fstatSync, writeFileSync, fsyncSync, closeSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { createPilotPreparation } from './prepare.mjs';

const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// One operator, one pre-provisioned local journal. Never take its path or a
// prepared intent from HTTP. A reservation is not permission to call Salesforce.
// Any prior marker, including an incomplete write, requires receipt readback.
export function createPilotReservation({ directory, ...options }) {
  const prepare = createPilotPreparation(options);
  const org = fcosSalesforceEnvironment('devee');
  const now = options.now ?? Date.now;
  const root = resolve(directory);
  const unavailable = () => new Error('DEVEE journal unavailable. Reconcile the original intent before proceeding.');
  function checkDirectory() {
    if (root !== directory || realpathSync(root) !== root) throw unavailable();
    const fd = openSync(root, constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = fstatSync(fd);
      if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) throw unavailable();
      return { dev: info.dev, ino: info.ino };
    } finally { closeSync(fd); }
  }
  const original = checkDirectory();
  return async function reserve(input) {
    const intent = await prepare(input);
    // The slot stays locked even when a new session, file source, request key
    // or Salesforce 18-character suffix is supplied after an uncertain result.
    const slot = digest([org.orgId, intent.destination.recordId.slice(0,15), intent.destination.slot]);
    const marker = { schema:1, slot, requestKey:intent.requestKey, planHash:intent.planHash,
      intentDigest:digest(intent), reservedAt:now() };
    const file = join(root, slot + '.json');
    try {
      const current = checkDirectory();
      if (current.dev !== original.dev || current.ino !== original.ino) throw unavailable();
      const fd = openSync(file, 'wx', 0o600);
      try {
        writeFileSync(fd, JSON.stringify(marker) + '\n');
        fsyncSync(fd);
      } finally { closeSync(fd); }
      const parent = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      try {
        const stat = fstatSync(parent);
        if (stat.dev !== original.dev || stat.ino !== original.ino) throw unavailable();
        fsyncSync(parent);
      } finally { closeSync(parent); }
    } catch { throw unavailable(); }
    return Object.freeze(marker);
  };
}
