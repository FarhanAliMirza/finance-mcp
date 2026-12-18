import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHostedApp } from '../src/hosted/app.js';
import { changeKey, database, listKeys, migrate } from '../src/hosted/database.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

test('hosted links isolate accounts and enforce the active-key limit', { skip: !TEST_DATABASE_URL }, async t => {
  const pool = database(TEST_DATABASE_URL);
  t.after(() => pool.end());
  await migrate(pool);
  const a = `test-${randomUUID()}`;
  const b = `test-${randomUUID()}`;
  const server = createHostedApp({ pool, origin: 'http://127.0.0.1' }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = new URL(`http://127.0.0.1:${server.address().port}/mcp`);

  const create = label => changeKey(pool, a, { action: 'create', label });
  const keys = await Promise.allSettled(['One', 'Two', 'Three', 'Four', 'Five'].map(create));
  assert.equal(keys.filter(result => result.status === 'rejected' && result.reason.code === 'key_limit').length, 2);
  const [first, second, third] = keys.filter(result => result.status === 'fulfilled').map(result => result.value);
  assert.equal((await listKeys(pool, a)).keys.length, 3);
  assert.equal(new Date(first.key.expiresAt) - new Date(first.key.createdAt), 90 * 86_400_000);
  assert.equal((await changeKey(pool, b, { action: 'create', label: 'Other' })).key.label, 'Other');
  const other = await changeKey(pool, b, { action: 'create', label: 'Other agent' });
  await assert.rejects(changeKey(pool, b, { action: 'revoke', id: first.key.id }), { code: 'key_not_found' });
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(new URL('/api/keys', url))).status, 503);

  async function connect(secret) {
    const client = new Client({ name: 'hosted-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    });
    await client.connect(transport);
    t.after(() => client.close());
    return client;
  }
  async function call(client, name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    return result.structuredContent;
  }
  const client1 = await connect(first.secret);
  const client2 = await connect(second.secret);
  const clientB = await connect(other.secret);
  const options = await call(client1, 'list_payment_options');
  assert.equal(options.options.length, 4);
  const { option } = await call(client1, 'add_payment_option', { parentId: 'upi', name: 'GPay' });
  const input = {
    requestKey: 'same-request', amountPaise: 15025, description: 'Coffee', category: 'Food',
    paymentMethodId: 'upi', paymentSubMethodId: option.id,
  };
  const receipts = await Promise.all([call(client1, 'add_expense', input), call(client2, 'add_expense', input)]);
  assert.equal(receipts[0].expense.id, receipts[1].expense.id);
  assert.deepEqual(receipts.map(receipt => receipt.replayed).sort(), [false, true]);
  const visible = await call(client2, 'summarize_expenses', { range: { period: 'today' }, descriptionContains: 'coffee' });
  assert.equal(visible.totalPaise, 15025);
  assert.equal(visible.byPaymentSubMethod[0].name, 'GPay');
  assert.equal((await call(clientB, 'summarize_expenses', { range: { period: 'today' } })).totalPaise, 0);
  const id = receipts[0].expense.id;
  for (const [name, args] of [['get_expense', { id }], ['edit_expense', { id, changes: { amountPaise: 1 } }],
    ['delete_expense', { id, confirmed: true }], ['archive_payment_option', { id: option.id }]]) {
    assert.equal((await clientB.callTool({ name, arguments: args })).isError, true);
  }
  await call(client1, 'set_monthly_budget', { amountPaise: 2000000 });
  assert.equal((await call(client2, 'get_monthly_budget')).remainingPaise, 1984975);
  assert.equal((await call(clientB, 'get_monthly_budget')).limitPaise, null);

  const replacement = await changeKey(pool, a, { action: 'replace', id: first.key.id });
  assert.equal((await listKeys(pool, a)).keys.length, 3);
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${first.secret}` } })).status, 401);
  const newClient = await connect(replacement.secret);
  assert.equal((await call(newClient, 'get_expense', { id })).expense.amountPaise, 15025);
  await pool.query("UPDATE finance.api_keys SET expires_at = now() - interval '1 second' WHERE id = $1", [third.key.id]);
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${third.secret}` } })).status, 401);
});
