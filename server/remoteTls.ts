/**
 * HTTPS for "Acesso pelo celular". Phones only allow offline mode, "install
 * as app" and WebCrypto (password-protected organizer) on secure pages, and a
 * LAN address can't get a public certificate. So this computer creates its
 * own small certificate authority once; the phone installs that certificate
 * (one time) and then trusts the https address of this computer.
 *
 * Files (in the app's data folder): ca.key.pem / ca.crt.pem (10 years) and
 * server.key.pem / server.crt.pem (renewed when the Wi-Fi address changes).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';

export interface TlsMaterial {
  key: string;
  cert: string;
  caCert: string;
  /** DER bytes of the CA certificate (what phones install). */
  caDer: Buffer;
  names: string[];
}

const newKeyPem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const serial = () => '01' + crypto.randomBytes(15).toString('hex');

function createCa(): { key: string; cert: string } {
  const { privateKey, publicKey } = newKeyPem();
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86400000);
  // ASCII only: certificate text fields here are plain strings.
  const host = os.hostname().replace(/[^\x20-\x7e]/g, '').slice(0, 40) || 'PC';
  const attrs = [
    { name: 'commonName', value: `LocalDrive Studio - ${host}` },
    { name: 'organizationName', value: 'LocalDrive Studio (somente este computador)' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create());
  return { key: privateKey, cert: forge.pki.certificateToPem(cert) };
}

function createLeaf(ca: { key: string; cert: string }, names: string[]): { key: string; cert: string } {
  const { privateKey, publicKey } = newKeyPem();
  const caCert = forge.pki.certificateFromPem(ca.cert);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  // iPhones refuse server certificates valid for more than 825 days.
  cert.validity.notAfter = new Date(Date.now() + 800 * 86400000);
  cert.setSubject([{ name: 'commonName', value: names[0] ?? 'localhost' }]);
  cert.setIssuer(caCert.subject.attributes);
  const isIp = (n: string) => /^[\d.]+$/.test(n) || n.includes(':');
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: names.map((n) => (isIp(n) ? { type: 7, ip: n } : { type: 2, value: n })) },
    { name: 'authorityKeyIdentifier', keyIdentifier: caCert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(ca.key), forge.md.sha256.create());
  return { key: privateKey, cert: forge.pki.certificateToPem(cert) };
}

const read = (f: string) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};
const writePrivate = (f: string, text: string) => fs.writeFileSync(f, text, { mode: 0o600 });

/** Names (LAN addresses + host names) the server certificate must cover. */
export function certificateNames(addresses: string[]): string[] {
  const host = os.hostname().toLowerCase().replace(/[^a-z0-9.-]/g, '');
  return [...new Set([...addresses, 'localhost', '127.0.0.1', ...(host ? [host, `${host}.local`] : [])])];
}

/** Loads or creates the CA and a server certificate for `names` (renewed if they changed). */
export function ensureTls(dir: string, names: string[]): TlsMaterial {
  fs.mkdirSync(dir, { recursive: true });
  const caKeyFile = path.join(dir, 'ca.key.pem');
  const caCertFile = path.join(dir, 'ca.crt.pem');
  let ca = { key: read(caKeyFile), cert: read(caCertFile) };
  if (!ca.key || !ca.cert) {
    ca = createCa();
    writePrivate(caKeyFile, ca.key);
    fs.writeFileSync(caCertFile, ca.cert);
  }
  const keyFile = path.join(dir, 'server.key.pem');
  const certFile = path.join(dir, 'server.crt.pem');
  const namesFile = path.join(dir, 'server.names.json');
  let leaf = { key: read(keyFile), cert: read(certFile) };
  const sameNames = read(namesFile) === JSON.stringify(names);
  let expired = true;
  try {
    expired = forge.pki.certificateFromPem(leaf.cert).validity.notAfter.getTime() < Date.now() + 30 * 86400000;
  } catch {
    expired = true;
  }
  if (!leaf.key || !leaf.cert || !sameNames || expired) {
    leaf = createLeaf(ca, names);
    writePrivate(keyFile, leaf.key);
    fs.writeFileSync(certFile, leaf.cert);
    fs.writeFileSync(namesFile, JSON.stringify(names));
  }
  const caDer = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(ca.cert))).getBytes(), 'binary');
  return { key: leaf.key, cert: leaf.cert, caCert: ca.cert, caDer, names };
}

/** SHA-256 fingerprint shown to the user to compare on the phone. */
export function fingerprint(der: Buffer): string {
  return crypto.createHash('sha256').update(der).digest('hex').toUpperCase().match(/.{2}/g)!.join(':');
}
