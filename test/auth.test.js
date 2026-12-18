import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createHostedApp } from '../src/hosted/app.js';
import { clerkIssuer, linkAccount } from '../src/hosted/auth.js';
import { database, migrate, changeKey } from '../src/hosted/database.js';

const origin = 'https://finance.example';
const publishableKey = 'pk_test_' + Buffer.from('login.example$').toString('base64');
const issuer = clerkIssuer(publishableKey);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwtKey = publicKey.export({ type: 'spki', format: 'pem' });
const subject = () => 'user_' + randomUUID().replaceAll('-', '');

function session(sub, overrides = {}, cat = 'cl_B7d4PD111AAA') {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: issuer, azp: origin, sub, sid: 'sess_test', iat: now, nbf: now - 5, exp: now + 60, ...overrides };
  const data = [{ alg: 'RS256', typ: 'JWT', kid: 'test', cat }, claims]
    .map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  return data + '.' + sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
}

async function serve(t, pool) {
  const server = createHostedApp({ pool, origin, publishableKey, jwtKey, keyManagementEnabled: true }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path, token, body, caller = origin) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { Origin: caller, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  });
}

test('dashboard checks Clerk signatures, session claims and request origin', async t => {
  assert.throws(() => createHostedApp({ origin: 'http://finance.example' }), /HTTPS/);
  const request = await serve(t, {});
  const id = subject();
  const valid = session(id);
  for (const claims of [{ iss: 'https://other.example' }, { azp: 'https://other.example' },
    { exp: 1 }, { sid: null }, { sts: 'pending' }, { nbf: 4000000000 }]) {
    assert.equal((await request('/api/keys', session(id, claims))).status, 401);
  }
  assert.equal((await request('/api/keys', session(id, {}, 'cl_B7d4PD222AAA'))).status, 401);
  assert.equal((await request('/api/keys', valid + 'x')).status, 401);
  assert.equal((await request('/api/keys', valid, {}, 'https://other.example')).status, 403);
  assert.equal((await request('/mcp', valid)).status, 401);
  assert.equal((await request('/api/login', valid, {})).status, 404);
  const config = await (await request('/app-config.js')).text();
  assert.ok(config.includes(publishableKey));
  assert.ok(!config.includes('PUBLIC KEY'));
});

test('only linked Clerk users manage local keys for their own ledger', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const pool = database(process.env.TEST_DATABASE_URL);
  t.after(() => pool.end());
  await migrate(pool);
  const request = await serve(t, pool);
  const id = subject();
  const token = session(id);
  const existing = randomUUID();
  const old = await changeKey(pool, existing, { action: 'create', label: 'existing' });
  assert.equal((await request('/api/keys', token)).status, 403);
  await linkAccount(pool, issuer, id, existing);
  await assert.rejects(linkAccount(pool, issuer, subject(), existing), { code: '23505' });
  const list = await request('/api/keys', token);
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).keys.map(key => key.id), [old.key.id]);
  const other = subject();
  await linkAccount(pool, issuer, other);
  const second = session(other);
  assert.equal((await request('/api/keys', second, { action: 'revoke', id: old.key.id })).status, 404);
  const created = await (await request('/api/keys', second, { action: 'create', label: 'agent' })).json();
  assert.match(created.secret, /^fmcp_/);
  assert.equal((await request('/api/keys', created.secret)).status, 401);
  assert.equal((await request('/mcp', created.secret)).status, 405);
  assert.equal((await request('/api/keys', second, { action: 'revoke', id: created.key.id })).status, 200);
  assert.equal((await request('/mcp', created.secret)).status, 401);
  assert.equal((await request('/mcp', old.secret)).status, 405);
});
