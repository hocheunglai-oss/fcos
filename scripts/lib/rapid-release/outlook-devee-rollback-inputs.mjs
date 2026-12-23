import { lstatSync, readFileSync } from 'node:fs';
import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';

const cases = [
  ['NOM B email body.pdf', '09699b78814238ed457859edd937e000ae4e5aa1d945466cfab612bb9bb74adf'],
  ['FCOS-DEVEE-synthetic-NOM-B.pdf', '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f'],
];

export function readExactDeveeRollbackPdfs({ bodyPath, attachmentPath }) {
  return [bodyPath, attachmentPath].map((path, index) => {
    const [filename, sha256] = cases[index];
    const bytes = readFileSync(path);
    if (bytes.subarray(0, 5).toString() !== '%PDF-' || createHash('sha256').update(bytes).digest('hex') !== sha256) {
      throw Error('DEVEE_ROLLBACK_REVIEWED_PDF_MISMATCH');
    }
    return { filename, bytes, sha256 };
  });
}

export function readDeveeRollbackJwt({ clientIdPath, privateKeyPath, publicCertificatePath }) {
  const readPrivate = path => {
    const stat = lstatSync(path);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid()) {
      throw Error('DEVEE_ROLLBACK_PRIVATE_FILE_PERMISSIONS');
    }
    return readFileSync(path, 'utf8');
  };
  const clientId = readPrivate(clientIdPath).trim();
  const privateKey = readPrivate(privateKeyPath);
  const certificate = new X509Certificate(readFileSync(publicCertificatePath));
  if (!/^[A-Za-z0-9._-]{20,256}$/u.test(clientId) || Date.parse(certificate.validTo) <= Date.now()
    || !certificate.checkPrivateKey(createPrivateKey(privateKey))) {
    throw Error('DEVEE_ROLLBACK_JWT_IDENTITY_MISMATCH');
  }
  return { clientId, privateKey };
}
