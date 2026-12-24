const app = 'FCOS_NOM_B_Filing_Production';
const oauth = app + '_oauth';

// These four reviewed public metadata files grant no user access. Use the
// native catalog member name for Global OAuth Settings.
export const nomBOAuthRegistration = Object.freeze({
  [`ExternalClientApplication:${app}`]: Object.freeze({
    path: `externalClientApps/${app}.eca-meta.xml`,
    sha256: 'b099feb9582c02cf372002edfa0b33ed55cd8a7382bff3e2056960c8ccbcbf87',
  }),
  [`ExtlClntAppGlobalOauthSettings:${app}_glbloauth`]: Object.freeze({
    path: `extlClntAppGlobalOauthSets/${app}_glbloauth.ecaGlblOauth-meta.xml`,
    sha256: '62e035ba4fb5927fc89b8cc854d7b3fade9f9f2225730915b2a571aa476c2542',
  }),
  [`ExtlClntAppOauthSettings:${oauth}`]: Object.freeze({
    path: `extlClntAppOauthSettings/${oauth}.ecaOauth-meta.xml`,
    sha256: '892f7a5b403b78ff2434f39fc5b6f5a650738b7d049c0df7ebd3386374406e0e',
  }),
  [`ExtlClntAppOauthConfigurablePolicies:${oauth}Plcy`]: Object.freeze({
    path: `extlClntAppOauthPolicies/${oauth}Plcy.ecaOauthPlcy-meta.xml`,
    sha256: '41bb91db8fbfc1e761a47e9fc1e9804cb5cf5f8e8ff758355b1be94411ff2728',
  }),
});

export const nomBOAuthCatalogControls = Object.freeze({
  ExternalClientApplication: 'FCOS_Protected_Release',
  ExtlClntAppGlobalOauthSettings: 'FCOS_Protected_Release_glbloauth',
  ExtlClntAppOauthSettings: 'FCOS_Protected_Release_oauth',
  ExtlClntAppOauthConfigurablePolicies: 'FCOS_Protected_Release_oauthPlcy',
});

export function reviewedNomBOAuthRegistration(components, baseline, candidate) {
  const pins = Object.entries(nomBOAuthRegistration);
  return components.length === pins.length
    && Boolean(baseline?.files)
    && pins.every(([component, { path, sha256 }]) => components.includes(component)
      && !Object.hasOwn(baseline.files, path) && candidate?.files?.[path]?.sha256 === sha256);
}
