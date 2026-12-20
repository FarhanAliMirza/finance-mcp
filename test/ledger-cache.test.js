import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerCache } from '../src/hosted/web/ledger-cache.js';

test('ledger reads share requests within one session and expire by query', async () => {
  let calls = 0, time = 0;
  const request = async () => ++calls;
  const { read } = ledgerCache(request, () => time);
  const first = read('/expenses/query', { limit: 25 });
  assert.equal(read('/expenses/query', { limit: 25 }), first);
  assert.equal(await first, 1);
  assert.equal(await read('/expenses/query', { limit: 25, offset: 25 }), 2);
  assert.equal(await read('/expenses/summary', { limit: 25 }), 3);
  assert.equal(await ledgerCache(request).read('/expenses/query', { limit: 25 }), 4);
  time = 29_999;
  assert.equal(await read('/expenses/query', { limit: 25 }), 1);
  time++;
  assert.equal(await read('/expenses/query', { limit: 25 }), 5);
});

test('writes always reach the API and invalidate affected ledger reads', async () => {
  let calls = 0;
  const { read, write } = ledgerCache(async () => ++calls);
  await read('/context');
  await read('/payment-options?includeArchived=true');
  await read('/budget?month=2026-12');
  await read('/expenses/summary');
  await write('/budget', {}, 'PUT');
  await write('/budget', {}, 'PUT');
  assert.equal(await read('/budget?month=2026-12'), 7);
  assert.equal(await read('/expenses/summary'), 4);
  await write('/expenses', {});
  assert.equal(await read('/expenses/summary'), 9);
  assert.equal(await read('/context'), 1);
  assert.equal(await read('/payment-options?includeArchived=true'), 2);
  await write('/payment-options', {});
  assert.equal(await read('/payment-options?includeArchived=true'), 11);
});

test('failed reads retry and late results cannot undo invalidation after a timeout', async () => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const { read, write } = ledgerCache(async () => {
    if (++calls === 2) return pending.promise;
    if (calls < 4) throw new Error('timeout');
    return 'fresh';
  });
  await assert.rejects(read('/budget'), /timeout/);
  const old = read('/budget');
  await assert.rejects(write('/expenses', {}), /timeout/);
  assert.equal(await read('/budget'), 'fresh');
  pending.resolve('old');
  await old;
  assert.equal(await read('/budget'), 'fresh');
  assert.equal(calls, 4);
});
