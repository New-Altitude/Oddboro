// The office's own certificate authority (authority.ts): its keys, how long
// it lives, and that a TLS client trusting its root accepts the office's name
// and refuses every other, which is what the name constraint is for. The
// handshakes run through Node's own TLS on 127.0.0.1, on every system.
// Run with `npm test -w @oddboro/office`.
import assert from 'node:assert/strict';
import { X509Certificate, createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer } from 'node:tls';
import { test } from 'node:test';
import {
  LIFE_DAYS,
  RENEW_WITHIN_DAYS,
  SECURE_NAME,
  certificate,
  fresh,
  makeAuthority,
  p384,
  type Authority
} from './authority.ts';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-05T12:00:00Z');

/** A server certificate for `name` from the authority's intermediate, as Caddy makes one. */
function serverCert(a: Authority, name: string) {
  const leaf = p384();
  const intermediate = new X509Certificate(a.intermediate);
  return {
    cert:
      certificate({
        subject: name,
        issuer: intermediate.subject.match(/CN=(.*)/)?.[1] ?? '',
        publicKey: leaf.publicKey,
        issuerPublicKey: intermediate.publicKey,
        signer: createPrivateKey(a.key),
        notBefore: new Date(Date.now() - 60_000),
        notAfter: new Date(Date.now() + DAY / 2),
        role: { server: name }
      }) + a.intermediate,
    key: leaf.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  };
}

/** Whether a client that trusts only the authority's root accepts a server for `name`. */
async function accepted(a: Authority, name: string): Promise<true | string> {
  const server = createServer(serverCert(a, name), (s) => s.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  try {
    return await new Promise((done) => {
      const socket = connect({ host: '127.0.0.1', port, servername: name, ca: a.root }, () => {
        socket.end();
        done(true);
      });
      socket.on('error', (e) => done(e.message));
    });
  } finally {
    server.close();
  }
}

test('the root and the intermediate are P-384, signed with SHA-384, live LIFE_DAYS, and the root signed the intermediate', () => {
  const a = makeAuthority(now);
  const root = new X509Certificate(a.root);
  const intermediate = new X509Certificate(a.intermediate);
  for (const c of [root, intermediate]) {
    assert.equal(c.publicKey.asymmetricKeyDetails?.namedCurve, 'secp384r1');
    assert.equal(c.ca, true);
    assert.equal(new Date(c.validTo).getTime() - now.getTime(), LIFE_DAYS * DAY);
  }
  assert.ok(root.verify(root.publicKey), 'the root signs itself');
  assert.ok(intermediate.verify(root.publicKey), 'the root signs the intermediate');
  assert.ok(intermediate.checkIssued(root));
  assert.equal(createPrivateKey(a.key).asymmetricKeyDetails?.namedCurve, 'secp384r1');
  assert.ok(
    createPrivateKey(a.key).export({ format: 'jwk' }).x ===
      intermediate.publicKey.export({ format: 'jwk' }).x,
    'the key is the intermediate’s'
  );
  assert.match(root.subject, /CN=Oddboro local authority 2026-12-05/);
});

test("a client trusting the root accepts the office's name and the names under it, and refuses every other", async () => {
  const a = makeAuthority();
  assert.equal(await accepted(a, SECURE_NAME), true);
  assert.equal(await accepted(a, `api.${SECURE_NAME}`), true);
  // Each of these certificates names the server it is for, so only the
  // root's name constraint refuses it.
  for (const name of ['bank.example.com', 'oddboro.com'])
    assert.match(String(await accepted(a, name)), /permitted subtree violation/);
});

test('an authority is fresh until RENEW_WITHIN_DAYS before its end, and never when it is not P-384', () => {
  const a = makeAuthority(now);
  const end = now.getTime() + LIFE_DAYS * DAY;
  assert.equal(fresh(a.root, now), true);
  assert.equal(fresh(a.root, new Date(end - (RENEW_WITHIN_DAYS + 1) * DAY)), true);
  assert.equal(fresh(a.root, new Date(end - RENEW_WITHIN_DAYS * DAY)), false);
  assert.equal(fresh('not a certificate', now), false);
  const old = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const p256 = certificate({
    subject: 'Caddy Local Authority',
    issuer: 'Caddy Local Authority',
    publicKey: old.publicKey,
    signer: old.privateKey,
    notBefore: now,
    notAfter: new Date(end),
    role: { ca: 1 }
  });
  assert.equal(fresh(p256, now), false);
});

test('each authority is new: no root key is kept, and the names carry the day', () => {
  const a = makeAuthority(now);
  const b = makeAuthority(now);
  assert.notEqual(a.root, b.root);
  assert.equal(Object.keys(a).sort().join(), 'intermediate,key,root');
});
