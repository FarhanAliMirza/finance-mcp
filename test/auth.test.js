import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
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

async function serve(t, pool, keyManagementEnabled = true, autoProvision = false) {
  const server = createHostedApp({
    pool, origin, publishableKey, jwtKey, keyManagementEnabled, autoProvision,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path, token, body, caller = origin, method = body ? 'POST' : 'GET') => fetch('http://127.0.0.1:' + server.address().port + path, {
    method, body: JSON.stringify(body),
    headers: { Origin: caller, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  });
}

test('Agent serves the repository skill as Markdown without exposing other files', async t => {
  const request = await serve(t, {}, false);
  const response = await request('/skills/finance-ledger/SKILL.md');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/markdown/);
  const source = new URL('../.agents/skills/finance-ledger/SKILL.md', import.meta.url);
  assert.equal(await response.text(), await readFile(source, 'utf8'));
  assert.equal((await request('/.agents/skills/finance-ledger/SKILL.md')).status, 404);
});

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
  assert.equal((await request('/api/ledger/context', valid + 'x')).status, 401);
  assert.equal((await request('/api/ledger/budget', valid, {}, 'https://other.example', 'PUT')).status, 403);
  assert.equal((await request('/api/keys', valid, {}, 'https://other.example')).status, 403);
  assert.equal((await request('/mcp', valid)).status, 401);
  assert.equal((await request('/api/login', valid, {})).status, 404);
  const config = await (await request('/app-config.js')).text();
  assert.ok(config.includes(publishableKey));
  assert.ok(!config.includes('PUBLIC KEY'));
});

test('linked owners can use their ledger with key management off', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const pool = database(process.env.TEST_DATABASE_URL);
  t.after(() => pool.end());
  await migrate(pool);
  const request = await serve(t, pool, false);
  const a = subject(), b = subject();
  const token = session(a), other = session(b);
  const path = '/api/ledger/expenses';
  assert.equal((await request('/api/ledger/context', token)).status, 403);
  await linkAccount(pool, issuer, a);
  await linkAccount(pool, issuer, b);
  assert.equal((await request('/api/keys', token)).status, 503);
  const catalog = await request('/api/ledger/payment-options', token);
  assert.equal(catalog.headers.get('cache-control'), 'no-store');
  assert.equal((await catalog.json()).options.length, 4);
  const data = { amountPaise: 15025, category: 'Food', description: 'Coffee', requestKey: randomUUID(), paymentMethodId: 'upi' };
  assert.equal((await request(path, token, { ...data, accountId: b })).status, 400);
  const rules = '/api/ledger/rules';
  const rule = await (await request(rules, token, { tag: 'Manual only', through: '2099-01-01' })).json();
  assert.ok(rule.id);
  assert.deepEqual((await (await request(rules, other)).json()).rules, []);
  const { expense } = await (await request(path, token, data)).json();
  assert.deepEqual(expense.tags, []);
  assert.equal((await request(rules + '/' + rule.id + '/remove', token, {})).status, 200);
  assert.equal((await (await request(path, token, data)).json()).replayed, true);
  const bulk = { expenseIds: [expense.id], tags: ['Mumbai'], action: 'add', confirmed: true };
  assert.equal((await request(path + '/tags', other, bulk)).status, 404);
  assert.equal((await request(path + '/tags', token, bulk)).status, 200);
  const { tags } = await (await request('/api/ledger/tags', token)).json();
  assert.equal(tags[0].name, 'Mumbai');
  assert.equal((await request('/api/ledger/tags/' + tags[0].id, token, { archived: true }, origin, 'PATCH')).status, 200);
  assert.deepEqual((await (await request('/api/ledger/tags', token)).json()).tags.map(t => t.name), ['Manual only']);
  const item = path + '/' + expense.id;
  const edit = { changes: { amountPaise: 20000 } };
  assert.equal((await request(item, other)).status, 404);
  assert.equal((await request(item, other, edit, origin, 'PATCH')).status, 404);
  assert.equal((await request(item + '/delete', other, { confirmed: true })).status, 404);
  assert.equal((await request(item, token, edit, origin, 'PATCH')).status, 200);
  const range = { period: 'this_month' };
  const summary = async user => (await request(path + '/summary', user, { range })).json();
  assert.equal((await summary(token)).totalPaise, 20000);
  assert.equal((await summary(other)).totalPaise, 0);
  const daily = async user => (await request(path + '/summary?daily=true', user, { range })).json();
  assert.deepEqual((await daily(token)).daily, [{ date: expense.date, totalPaise: 20000 }]);
  assert.deepEqual((await daily(other)).daily, []);
  assert.equal((await request(item + '/delete', token, {})).status, 400);
  assert.equal((await request(item + '/delete', token, { confirmed: true })).status, 200);
  assert.equal((await request(path, token, data)).status, 409);
});

test('first sign-in provisions one private ledger and preserves existing links', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const pool = database(process.env.TEST_DATABASE_URL);
  t.after(() => pool.end());
  await migrate(pool);
  const request = await serve(t, pool, true, true);
  const owner = subject(), newcomer = subject(), rejected = subject();
  const existing = await linkAccount(pool, issuer, owner);
  const old = await changeKey(pool, existing, { action: 'create', label: 'existing' });
  const list = '/api/keys';
  const readLinks = () => pool.query(
    'SELECT user_id, account_id FROM finance.dashboard_users WHERE issuer = $1 AND user_id = ANY($2)',
    [issuer, [owner, newcomer, rejected]]);

  assert.equal((await request(list, session(rejected, { sts: 'pending' }))).status, 401);
  assert.deepEqual((await readLinks()).rows, [{ user_id: owner, account_id: existing }]);
  const token = session(newcomer);
  const responses = await Promise.all(Array.from({ length: 6 }, () => request(list, token)));
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).keys, []);
  }
  const { rows } = await readLinks();
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.user_id === owner).account_id, existing);
  const provisioned = rows.find(row => row.user_id === newcomer).account_id;
  assert.notEqual(provisioned, existing);
  const options = await request('/api/ledger/payment-options', token);
  assert.equal((await options.json()).options.length, 4);
  assert.deepEqual((await (await request(list, session(owner))).json()).keys.map(key => key.id), [old.key.id]);

  await pool.query('UPDATE finance.dashboard_users SET revoked_at = now() WHERE issuer = $1 AND user_id = $2',
    [issuer, newcomer]);
  assert.equal((await request(list, token)).status, 403);
  assert.equal((await readLinks()).rows.find(row => row.user_id === newcomer).account_id, provisioned);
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
