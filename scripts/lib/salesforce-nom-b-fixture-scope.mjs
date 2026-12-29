const permission = 'FCOS_Outlook_Pilot_Fixture_Operator';
const handler = 'classes/StemTriggerHandler.cls';
const handlerPreimage = '52c1086aafe1c9765079d73d84c43c1334a437c9775585d6939240e7d8e228e9';
const descriptorPreimage = 'a1499a395f5cb2b7d6f5bf91daccbe6b14f400fa35d2fb86675f3a3651cd1d65';
const components = new Set([
  'ApexClass:FcosOutlookPilotFixtureTest', 'ApexClass:FcosOutlookPilotStemFactory', 'ApexClass:StemTriggerHandler',
  'CustomPermission:' + permission, 'PermissionSet:' + permission,
]);

export const nomBPilotFixtureFiles = Object.freeze({
  'classes/FcosOutlookPilotFixtureTest.cls': 'f0088e3391adbc480f5bd7376f18f35b0a658623f89155bd7a2d132db88cb305',
  'classes/FcosOutlookPilotFixtureTest.cls-meta.xml': 'a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32',
  'classes/FcosOutlookPilotStemFactory.cls': 'eb3ebf04736f1e6f61aeafe213a9cd4c45834410c9adac7aeaf3a5567d41715e',
  'classes/FcosOutlookPilotStemFactory.cls-meta.xml': 'a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32',
  [handler]: 'fd02d334940cffad22cdc97d277cc729217c551f1b0aef122b8153c43e223dbc',
  'classes/StemTriggerHandler.cls-meta.xml': '1edc9871879ed075be0ad242c8d0618c61357ef2a6e01660f2d66877cbbd70b0',
  ['customPermissions/' + permission + '.customPermission-meta.xml']: 'c5df37a440e6221e6298b59c48bdce3bdb8b0c7544020867718e9a8925c66d55',
  ['permissionsets/' + permission + '.permissionset-meta.xml']: 'c28c28b07b0341ebc9c801c733664c73f13b7d986617111df2095d705eabd9e5',
});

export function reviewedNomBPilotFixtureScope(manifest, baseline, candidate, testPlan) {
  const prior = baseline?.files;
  const after = candidate?.files;
  const tests = testPlan?.tests;
  return manifest.length === components.size && new Set(manifest).size === components.size
    && manifest.every(component => components.has(component))
    && prior?.[handler]?.sha256 === handlerPreimage && Boolean(after)
    && Array.isArray(tests) && tests.length === 2
    && tests.includes('FcosOutlookPilotFixtureTest') && tests.includes('StemTriggerHandlerTest')
    && testPlan.minimumTests >= 14
    && Object.entries(nomBPilotFixtureFiles).every(([path, expected]) => {
      const before = path === handler ? handlerPreimage : path === handler + '-meta.xml' ? descriptorPreimage : undefined;
      return prior[path]?.sha256 === before && after[path]?.sha256 === expected;
    })
    && [...Object.keys(prior), ...Object.keys(after)].every(path => Object.hasOwn(nomBPilotFixtureFiles, path)
      || prior[path]?.sha256 === after[path]?.sha256);
}
