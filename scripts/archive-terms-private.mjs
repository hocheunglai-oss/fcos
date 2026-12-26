// Offline only. Input is a private, consistent export with records, history,
// jobs and files/<record UUID>/<file UUID>. Never print customer content.
import { mkdir, readFile, writeFile, realpath, lstat } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const uuid = value => {
  assert.ok(typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value));
  return value;
};
export async function archive(source, target) {
  const root = await realpath(source);
  const dest = resolve(target);
  assert.ok(await realpath(dirname(dest)) === dirname(dest));
  assert.ok(!dest.startsWith(root + '/') && !dest.startsWith(process.cwd() + '/'));
  await mkdir(dest,{mode:0o700});
  const manifest = {};
  async function copy(relative, expected) {
    const path = join(root,relative);
    assert.ok(await realpath(path) === path && (await lstat(path)).isFile());
    const bytes = await readFile(path);
    const sha = digest(bytes);
    if (expected) assert.ok(sha === expected,'Archive source digest mismatch');
    if (!manifest[relative]) {
      const output = join(dest,relative);
      await mkdir(dirname(output),{recursive:true,mode:0o700});
      await writeFile(output,bytes,{flag:'wx',mode:0o600});
      manifest[relative] = digest(await readFile(output));
    }
    assert.ok(manifest[relative] === sha);
    return bytes;
  }
  const records = JSON.parse(await copy('records.json'));
  const history = JSON.parse(await copy('history.json'));
  const jobs = JSON.parse(await copy('jobs.json'));
  assert.ok(Array.isArray(records) && Array.isArray(history) && Array.isArray(jobs));
  const ids = new Set(records.map(r=>uuid(r.id)));
  assert.ok(ids.size === records.length && history.every(h=>ids.has(h.record_id)) && jobs.every(j=>ids.has(j.record_id)));
  for (const record of records) {
    const versions = history.filter(h=>h.record_id===record.id).sort((a,b)=>a.revision-b.revision);
    assert.ok(versions.length>0 && versions.length===record.revision && versions.every((v,i)=>
      v.revision===i+1 && v.snapshot.id===record.id && v.snapshot.revision===v.revision));
    assert.deepEqual(versions.at(-1).snapshot,record.payload);
    for (const {snapshot} of versions) {
      for (const file of snapshot.files) {
        assert.ok(/^[a-f0-9]{64}$/.test(file.sha256));
        await copy('files/'+record.id+'/'+uuid(file.id),file.sha256);
      }
    }
  }
  const pending = jobs.filter(j=>j.status!=='done');
  const report = {records:ids.size,versions:history.length,files:Object.keys(manifest).length-3,
    pendingJobs:pending.length,openDrafts:records.reduce((n,r)=>n+(r.payload.drafts||[]).filter(d=>d.status!=='matched').length,0)};
  await writeFile(join(dest,'verified.json'),JSON.stringify({report,manifest}),{mode:0o600,flag:'wx'});
  return report;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(await archive(process.argv[2],process.argv[3])); }
  catch { console.error('Archive incomplete. Check private source, revisions and file hashes. Preserve originals.'); process.exitCode=1; }
}
