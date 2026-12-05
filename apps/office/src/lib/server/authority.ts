// The office's own certificate authority, for https://local.oddboro.com when
// the office runs its own Caddy (address.ts). Caddy's built-in authority makes
// a P-256 root that lives 10 years, keeps its key on disk, and may vouch for
// any name, so a computer that trusts it trusts more than the office needs.
// This one is smaller:
//
// - P-384 keys and SHA-384 signatures for the root and the intermediate.
// - The root may vouch only for local.oddboro.com and the names under it, and
//   never for an IP address (a critical name constraint). A browser refuses
//   any other certificate it signs, even one made with its key.
// - The root's key is never written down. It signs the intermediate once and
//   is dropped, so there is no root key on disk to steal. Caddy needs only
//   the intermediate's key to sign the office's 12-hour certificates, and
//   does not renew an intermediate it was given (modules/caddypki/maintain.go
//   in Caddy 2.11).
// - Both live `LIFE_DAYS`. In the last `RENEW_WITHIN_DAYS` the office makes a
//   new one, and the owner trusts it the way they trusted the first.
//
// Node can read a certificate but not make one, so this file writes the few
// DER structures it needs (RFC 5280) and signs them with node:crypto.
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
  X509Certificate
} from 'node:crypto';
import { HOSTS } from './hosts.ts';

/** The one name the office serves over HTTPS, and all the authority may vouch for. */
export const SECURE_NAME = HOSTS[0];
/** How long the root and the intermediate live. */
export const LIFE_DAYS = 730;
/** How close to the end the office makes the next authority. */
export const RENEW_WITHIN_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
/** A clock a little behind still accepts a new certificate. */
const SKEW = 60 * 60 * 1000;

/** An authority as Caddy reads it: PEM text for each file. */
export type Authority = { root: string; intermediate: string; key: string };

// DER, the few shapes a certificate needs.
const tlv = (tag: number, body: Buffer): Buffer => {
  const n = body.length;
  const len =
    n < 0x80
      ? Buffer.from([n])
      : n < 0x100
        ? Buffer.from([0x81, n])
        : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => tlv(0x31, Buffer.concat(parts));
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (b: Buffer) => tlv(0x04, b);
/** A BIT STRING of whole bytes. */
const bits = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
/** A non-negative INTEGER from its big-endian bytes. */
const uint = (b: Buffer): Buffer => {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0 && b[i + 1] < 0x80) i++;
  const v = b.subarray(i);
  return tlv(0x02, v[0] >= 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v);
};
const oid = (dotted: string): Buffer => {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [a * 40 + b];
  for (const n of rest) {
    const groups = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) groups.unshift((v & 0x7f) | 0x80);
    out.push(...groups);
  }
  return tlv(0x06, Buffer.from(out));
};
/** UTCTime, which RFC 5280 asks for until 2050. */
const time = (d: Date): Buffer => {
  const s = d.toISOString().replace(/[-:T]/g, '').slice(2, 14);
  return tlv(d.getUTCFullYear() < 2050 ? 0x17 : 0x18, Buffer.from(`${s}Z`, 'ascii'));
};
const name = (cn: string) =>
  seq(
    set(seq(oid('2.5.4.10'), tlv(0x0c, Buffer.from('Oddboro')))),
    set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn))))
  );
const extension = (id: string, critical: boolean, value: Buffer) =>
  seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));

const ECDSA_SHA384 = seq(oid('1.2.840.10045.4.3.3'));

/** The public key's own bytes, as the key identifiers hash them. */
function publicPoint(key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' });
  return Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? '', 'base64url'),
    Buffer.from(jwk.y ?? '', 'base64url')
  ]);
}
const keyId = (key: KeyObject) => createHash('sha1').update(publicPoint(key)).digest();

/** What a certificate says and who signs it. */
export type CertificateSpec = {
  subject: string;
  issuer: string;
  publicKey: KeyObject;
  /** The issuer's public key, for the authority key identifier; none on a root. */
  issuerPublicKey?: KeyObject;
  signer: KeyObject;
  notBefore: Date;
  notAfter: Date;
  /** A certificate authority with this many authorities allowed below it, or a server's certificate. */
  role: { ca: number } | { server: string };
};

/** Only `SECURE_NAME` and the names under it; never an IPv4 or IPv6 address. */
const nameConstraints = () =>
  seq(
    tlv(0xa0, seq(tlv(0x82, Buffer.from(SECURE_NAME, 'ascii')))),
    tlv(0xa1, Buffer.concat([seq(tlv(0x87, Buffer.alloc(8))), seq(tlv(0x87, Buffer.alloc(32)))]))
  );

/** One certificate, as PEM. */
export function certificate(spec: CertificateSpec): string {
  const role = spec.role;
  const extensions = [
    ...('ca' in role
      ? [
          // basicConstraints, keyUsage keyCertSign and cRLSign, nameConstraints
          extension('2.5.29.19', true, seq(bool(true), uint(Buffer.from([role.ca])))),
          extension('2.5.29.15', true, tlv(0x03, Buffer.from([1, 0x06]))),
          extension('2.5.29.30', true, nameConstraints())
        ]
      : [
          // basicConstraints (not an authority), keyUsage digitalSignature,
          // extKeyUsage serverAuth, subjectAltName
          extension('2.5.29.19', true, seq()),
          extension('2.5.29.15', true, tlv(0x03, Buffer.from([7, 0x80]))),
          extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),
          extension('2.5.29.17', false, seq(tlv(0x82, Buffer.from(role.server, 'ascii'))))
        ]),
    // subjectKeyIdentifier
    extension('2.5.29.14', false, octets(keyId(spec.publicKey))),
    ...(spec.issuerPublicKey
      ? // authorityKeyIdentifier
        [extension('2.5.29.35', false, seq(tlv(0x80, keyId(spec.issuerPublicKey))))]
      : [])
  ];
  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  const tbs = seq(
    tlv(0xa0, uint(Buffer.from([2]))),
    uint(serial),
    ECDSA_SHA384,
    name(spec.issuer),
    seq(time(spec.notBefore), time(spec.notAfter)),
    name(spec.subject),
    spec.publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...extensions))
  );
  const signature = sign('sha384', tbs, { key: spec.signer, dsaEncoding: 'der' });
  const der = seq(tbs, ECDSA_SHA384, bits(signature));
  const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/** A P-384 key pair. */
export const p384 = () => generateKeyPairSync('ec', { namedCurve: 'secp384r1' });

/**
 * A new authority: a root that signs one intermediate and is then dropped,
 * and the intermediate with its key. Its names carry the day it was made, so
 * the owner can tell one from the next in their list of authorities.
 */
export function makeAuthority(now = new Date()): Authority {
  const day = now.toISOString().slice(0, 10);
  const rootName = `Oddboro local authority ${day}`;
  const notBefore = new Date(now.getTime() - SKEW);
  const notAfter = new Date(now.getTime() + LIFE_DAYS * DAY);
  const root = p384();
  const intermediate = p384();
  return {
    root: certificate({
      subject: rootName,
      issuer: rootName,
      publicKey: root.publicKey,
      signer: root.privateKey,
      notBefore,
      notAfter,
      role: { ca: 1 }
    }),
    intermediate: certificate({
      subject: `Oddboro local intermediate ${day}`,
      issuer: rootName,
      publicKey: intermediate.publicKey,
      issuerPublicKey: root.publicKey,
      signer: root.privateKey,
      notBefore,
      notAfter,
      role: { ca: 0 }
    }),
    key: intermediate.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  };
}

/** Whether an authority's root is P-384 and has more than `RENEW_WITHIN_DAYS` left. */
export function fresh(rootPem: string, now = new Date()): boolean {
  try {
    const root = new X509Certificate(rootPem);
    const curve = root.publicKey.asymmetricKeyDetails?.namedCurve;
    return (
      curve === 'secp384r1' &&
      new Date(root.validTo).getTime() - now.getTime() > RENEW_WITHIN_DAYS * DAY
    );
  } catch {
    return false;
  }
}

/** A certificate's SHA-1 thumbprint, as macOS and Windows name it in their stores. */
export const thumbprint = (pem: string) => new X509Certificate(pem).fingerprint.replaceAll(':', '');
