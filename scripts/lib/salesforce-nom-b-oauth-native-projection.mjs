import { X509Certificate } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { salesforcePromotionHash } from './salesforce-promotion-journal.mjs';
import { nomBOAuthRegistration } from './salesforce-nom-b-oauth-registration.mjs';

const namespace = 'http://soap.sforce.com/2006/04/metadata';
const app = 'FCOS_NOM_B_Filing_Production';
const pins = new Map(Object.entries(nomBOAuthRegistration).map(([component, pin]) => [pin.path, {
  ...pin, type: component.split(':')[0],
}]));
const globalDefaults = Object.freeze({
  isCodeCredFlowEnabled: 'false',
  isCodeCredPostOnly: 'false',
  isConsumerSecretOptional: 'false',
  isDPopEnabled: 'false',
  isEnforceRefreshTokenTTL: 'true',
  isIntrospectAllTokens: 'false',
  isNamedUserJwtEnabled: 'false',
  isPkceRequired: 'true',
  isRefreshTokenRotationEnabled: 'true',
  isSecretRequiredForRefreshToken: 'false',
  isSecretRequiredForTokenExchange: 'false',
  shouldRotateConsumerKey: 'false',
  shouldRotateConsumerSecret: 'false',
});
const policyDefaults = Object.freeze({
  refreshTokenPolicyType: 'SpecificLifetime',
  refreshTokenValidityPeriod: '365',
  refreshTokenValidityUnit: 'Days',
});
const blank = node => node.type === 'text' && !node.data.trim();

function metadataFields(bytes, type) {
  const xml = bytes.toString('utf8');
  if (!Buffer.from(xml).equals(bytes) || /<!|xml:space/iu.test(xml)) return null;
  const nodes = parseDocument(xml, { xmlMode: true, decodeEntities: true }).children
    .filter(node => !blank(node) && !(node.type === 'directive' && node.name === '?xml'));
  const [root] = nodes;
  if (nodes.length !== 1 || root.type !== 'tag' || root.name !== type
    || root.attribs.xmlns !== namespace || Object.keys(root.attribs).length !== 1) return null;
  const fields = new Map();
  for (const leaf of root.children.filter(node => !blank(node))) {
    if (leaf.type !== 'tag' || Object.keys(leaf.attribs).length || fields.has(leaf.name)
      || leaf.children.length !== 1 || leaf.children[0].type !== 'text') return null;
    fields.set(leaf.name, leaf.children[0].data);
  }
  return fields;
}

function certificateDer(value) {
  const match = /^-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END CERTIFICATE-----$/u.exec(value.trim());
  const encoded = (match?.[1] ?? value).replace(/\s/gu, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) return null;
  const certificate = new X509Certificate(bytes);
  return certificate.raw.equals(bytes) ? certificate.raw : null;
}

export function matchesNomBOAuthNativeProjection({ name, source, native, orgId }) {
  const pin = pins.get(name);
  if (!pin || !/^00D[A-Za-z0-9]{15}$/u.test(orgId) || salesforcePromotionHash(source) !== pin.sha256) return false;
  const expected = metadataFields(source, pin.type);
  const observed = metadataFields(native, pin.type);
  if (!expected || !observed) return false;
  const org = orgId.slice(0, 15);
  const take = (key, verify) => {
    const value = observed.get(key);
    return !expected.has(key) && value !== undefined && verify(value) && observed.delete(key);
  };
  const defaults = values => Object.entries(values).every(([key, value]) => take(key, actual => actual === value));
  switch (pin.type) {
    case 'ExternalClientApplication':
      if (!take('orgScopedExternalApp', value => value === org + ':' + app)) return false;
      break;
    case 'ExtlClntAppGlobalOauthSettings':
      // Compare the public certificate in memory. Salesforce generates the
      // consumer key for this org; never include it in evidence or errors.
      if (!defaults(globalDefaults) || !take('consumerKey', value => /^[A-Za-z0-9._-]{20,256}$/u.test(value))) return false;
      try {
        const reviewed = certificateDer(expected.get('certificate') ?? '');
        const actual = certificateDer(observed.get('certificate') ?? '');
        if (!reviewed || !actual || !reviewed.equals(actual)) return false;
      } catch {
        return false;
      }
      expected.delete('certificate');
      observed.delete('certificate');
      break;
    case 'ExtlClntAppOauthConfigurablePolicies':
      if (!defaults(policyDefaults)) return false;
      break;
    case 'ExtlClntAppOauthSettings':
      if (!defaults({ isFirstPartyAppEnabled: 'false' }) || !take('oauthLink', value => {
        const [linkedOrg, consumer, ...extra] = value.split(':');
        return linkedOrg === org && /^888[A-Za-z0-9]{12}$/u.test(consumer) && extra.length === 0;
      })) return false;
      break;
  }
  return observed.size === expected.size && [...expected].every(([key, value]) => observed.get(key) === value);
}
