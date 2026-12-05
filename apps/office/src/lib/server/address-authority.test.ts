// The office's own Caddy on the office's own authority (address.ts with
// authority.ts): the Caddyfile that points Caddy at it, and Make it secure
// moving an office to a new one, from Caddy's built-in authority or from one
// near its end. Every command is a stand-in that succeeds and is recorded;
// nothing is trusted, started or asked of this computer. Its own file, since
// it sets the office's address to its own Caddy before address.ts loads.
// Run with `npm test -w @oddboro/office`.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { afterEach, mock, test } from 'node:test';
import { home } from '@oddboro/ledger';
import { LIFE_DAYS, fresh, makeAuthority, thumbprint } from './authority.ts';

process.env.OFFICE_ADDRESS = 'own';
const { ownCaddyfile, secureAddress } = await import('./address.ts');

const DAY = 24 * 60 * 60 * 1000;
const CADDY = join(home(), 'caddy');
const AUTHORITY = join(CADDY, 'authority');
const NEXT = join(CADDY, 'authority-next');

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  rmSync(CADDY, { recursive: true, force: true });
});

test('the Caddyfile gives Caddy the root without its key and the intermediate with its, asks for a P-384 key, and quotes each path with forward slashes', () => {
  const file = ownCaddyfile('windows', 'C:\\Users\\An Owner\\caddy\\authority');
  assert.match(
    file,
    /\troot \{\n\t+cert "C:\/Users\/An Owner\/caddy\/authority\/root\.crt"\n\t+\}/
  );
  assert.match(
    file,
    /\tintermediate \{\n\t+cert "C:\/Users\/An Owner\/caddy\/authority\/intermediate\.crt"\n\t+key "C:\/Users\/An Owner\/caddy\/authority\/intermediate\.key"\n/
  );
  assert.match(file, /issuer internal \{\n\t+ca oddboro\n/);
  assert.match(file, /\tkey_type p384\n/);
  assert.doesNotMatch(file, /tls internal/);
});

/**
 * Press Make it secure on `platform` with every command succeeding, and the
 * office answering over HTTPS at once after Caddy restarts. Gives each command
 * with its arguments.
 */
async function secureOn(platform: NodeJS.Platform): Promise<string[][]> {
  const started: string[][] = [];
  mock.method(
    childProcess,
    'execFile',
    (
      cmd: string,
      args: string[],
      _o: object,
      done: (e: null, out: string, err: string) => void
    ) => {
      started.push([cmd, ...args]);
      done(null, '', '');
      return {};
    }
  );
  mock.method(https, 'request', (_o: object, answer: (res: EventEmitter) => void) => {
    const req = new EventEmitter() as EventEmitter & { end: () => void };
    req.end = () => {
      const res = Object.assign(new EventEmitter(), { statusCode: 200 });
      answer(res);
      res.emit('data', JSON.stringify({ office: true }));
      res.emit('end');
    };
    return req;
  });
  mock.method(dns, 'lookup', async () => {
    throw new Error('no answer');
  });
  mock.method(globalThis, 'fetch', async () => {
    throw new Error('nothing answers');
  });
  syncBuiltinESMExports();
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform });
  try {
    await secureAddress();
  } finally {
    if (real) Object.defineProperty(process, 'platform', real);
  }
  return started;
}

/** An office whose own Caddy signs with an authority that ends in 10 days. Gives its root. */
function endingAuthority(): string {
  const old = makeAuthority(new Date(Date.now() - (LIFE_DAYS - 10) * DAY));
  mkdirSync(AUTHORITY, { recursive: true });
  writeFileSync(join(AUTHORITY, 'root.crt'), old.root);
  writeFileSync(join(AUTHORITY, 'intermediate.crt'), old.intermediate);
  writeFileSync(join(AUTHORITY, 'intermediate.key'), old.key);
  writeFileSync(join(CADDY, 'Caddyfile'), ownCaddyfile(undefined));
  return old.root;
}

/** The authority the office's Caddy signs with after Make it secure, checked whole. */
function movedTo(old?: string): string {
  const root = readFileSync(join(AUTHORITY, 'root.crt'), 'utf8');
  assert.ok(fresh(root), 'the new root is P-384 with its whole life ahead');
  assert.notEqual(root, old);
  assert.equal(existsSync(NEXT), false, 'the next authority became the current one');
  assert.deepEqual(
    ['intermediate.crt', 'intermediate.key', 'root.crt'],
    ['intermediate.crt', 'intermediate.key', 'root.crt'].filter((f) =>
      existsSync(join(AUTHORITY, f))
    )
  );
  if (process.platform !== 'win32')
    assert.equal(statSync(join(AUTHORITY, 'intermediate.key')).mode & 0o777, 0o600);
  assert.match(readFileSync(join(CADDY, 'Caddyfile'), 'utf8'), /ca oddboro/);
  return root;
}

test('on a Mac, an authority near its end is replaced in one password dialog that trusts the new root and takes off the old one', async () => {
  const old = endingAuthority();
  const started = await secureOn('darwin');
  movedTo(old);
  const dialog = started.find(([cmd]) => cmd === 'osascript')?.at(-1) ?? '';
  const oldPath = join(AUTHORITY, 'root.crt');
  assert.ok(dialog.includes(`security remove-trusted-cert -d '${oldPath}'`), dialog);
  assert.ok(dialog.includes(`security delete-certificate -Z ${thumbprint(old)} `), dialog);
  assert.ok(
    dialog.endsWith(
      `security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain '${join(NEXT, 'root.crt')}'`
    ),
    dialog
  );
});

test('on Windows, the old root comes off the owner’s list before the new one goes on, each in its own dialog', async () => {
  const old = endingAuthority();
  const started = await secureOn('win32');
  movedTo(old);
  const certutil = started.filter(([cmd]) => cmd === 'certutil.exe').map((c) => c.slice(1));
  assert.deepEqual(certutil, [
    ['-user', '-delstore', 'Root', thumbprint(old)],
    ['-user', '-addstore', 'Root', join(NEXT, 'root.crt')]
  ]);
});

test('on Linux, the new root goes in the system list through pkexec', async () => {
  const old = endingAuthority();
  const started = await secureOn('linux');
  movedTo(old);
  const script = started.find(([cmd]) => cmd === 'pkexec')?.at(-1) ?? '';
  assert.ok(script.includes(`trust anchor --store '${join(NEXT, 'root.crt')}'`), script);
  assert.ok(script.includes('/usr/local/share/ca-certificates/oddboro-caddy.crt'), script);
});

test("an office set up on Caddy's built-in authority moves to its own on Make it secure", async () => {
  mkdirSync(CADDY, { recursive: true });
  writeFileSync(join(CADDY, 'Caddyfile'), 'local.oddboro.com {\n\ttls internal\n}\n');
  const started = await secureOn('darwin');
  movedTo();
  assert.ok(started.some(([cmd]) => cmd === 'osascript'));
});

test('an authority with its life ahead is trusted as it is, with nothing taken off', async () => {
  const a = makeAuthority();
  mkdirSync(AUTHORITY, { recursive: true });
  writeFileSync(join(AUTHORITY, 'root.crt'), a.root);
  writeFileSync(join(AUTHORITY, 'intermediate.crt'), a.intermediate);
  writeFileSync(join(AUTHORITY, 'intermediate.key'), a.key);
  writeFileSync(join(CADDY, 'Caddyfile'), ownCaddyfile(undefined));
  const started = await secureOn('darwin');
  assert.equal(readFileSync(join(AUTHORITY, 'root.crt'), 'utf8'), a.root);
  assert.deepEqual(
    started.find(([cmd]) => cmd === 'osascript')?.at(-1),
    `security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain '${join(AUTHORITY, 'root.crt')}'`
  );
});
