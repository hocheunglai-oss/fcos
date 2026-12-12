import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { readLifecycleNativeInventory } from './proforma-lifecycle-native.mjs';

const raw=readFileSync(new URL('../../../config/proforma-lifecycle-recovery/native.json',import.meta.url));
check(digest(raw)==='0f5fc4a75f1616ed7327d48918530539737216e3a024f7280476c564af061fcf','PROFORMA_RECOVERY_INVENTORY_PINS_CHANGED');
const pins=JSON.parse(raw);
export const correctedInventoryDigest=stage=>({before:digest(pins.before[stage].files),after:digest(pins.after)});

function below(root, dir=root) {
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    check(entry.isDirectory()||entry.isFile(),'PROFORMA_RECOVERY_NATIVE_PATH_CHANGED');
    const path=join(dir,entry.name);
    return entry.isDirectory()?below(root,path):[relative(root,path)];
  });
}

function normalized(path, bytes) {
  let value=bytes.toString('utf8');
  check(Buffer.from(value).equals(bytes),'PROFORMA_RECOVERY_NATIVE_ENCODING_CHANGED');
  value=value.replace(/\r\n/g,'\n').replace(/\n$/,'');
  return path.endsWith('-meta.xml')?value.replace(/>\n[ \t]+(?=<)/g,'>\n'):value;
}

export function assertRecoveryInventory({ directory, phase, messages, environment }) {
  const baseline=pins.before[environment.key];
  check(baseline?.proof.org===environment.orgId&&['before','after'].includes(phase)&&Array.isArray(messages)&&!messages.length,
    'PROFORMA_RECOVERY_NATIVE_TARGET_CHANGED');
  const expected=phase==='before'?baseline.files:pins.after;
  const paths=Object.keys(expected).sort();
  check(digest(below(directory).sort())===digest([...paths,'package.xml'].sort())
    && digest(readFileSync(join(directory,'package.xml')))===baseline.manifest,'PROFORMA_RECOVERY_NATIVE_SCOPE_CHANGED');
  const observed=Object.fromEntries(paths.map(path=>{
    const data=readFileSync(join(directory,path));
    return [path,digest(phase==='before'?data:normalized(path,data))];
  }));
  const inventoryDigest=digest(observed);
  check(inventoryDigest===digest(expected),'PROFORMA_RECOVERY_NATIVE_CONTENT_CHANGED');
  return {inventoryDigest};
}

export function readRecoveryInventory(input) {
  return readLifecycleNativeInventory({...input,verify:checked=>assertRecoveryInventory({...checked,environment:input.environment})});
}
