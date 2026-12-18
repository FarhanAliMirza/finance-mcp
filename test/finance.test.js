import assert from 'node:assert/strict';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { dateRange, isCalendarDate } from '../src/dates.js';
import { Ledger } from '../src/ledger.js';

const serverPath = fileURLToPath(new URL('../src/server.js', import.meta.url));
const coffee = { requestKey: 'coffee-1', amountPaise: 15025, category: 'Food', description: 'Coffee', paymentMethodId: null };
const allDecember = { period: 'custom', from: '2026-12-01', through: '2026-12-31' };

async function connect(path) {
  const client = new Client({ name: 'finance-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [serverPath], stderr: 'pipe',
    env: { FINANCE_DB_PATH: path, FINANCE_TIMEZONE: 'Asia/Kolkata' },
  }));
  return client;
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

async function expectError(client, name, args, code) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, true);
  if (code) assert.equal(JSON.parse(result.content[0].text).code, code);
}

test('stdio tools persist expenses and preserve payment and retry semantics', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'finance-mcp-test-'));
  const path = join(directory, 'ledger.sqlite');
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    await rm(path, { force: true });
    await rmdir(directory);
  });
  const first = await connect(path);
  clients.push(first);
  const second = await connect(path);
  clients.push(second);

  const { tools } = await first.listTools();
  assert.equal(tools.length, 13);
  const { today, currency } = await call(first, 'ledger_context');
  assert.equal(currency, 'INR');
  assert.ok(isCalendarDate(today));
  const { options } = await call(first, 'list_payment_options');
  assert.deepEqual(options.map(option => option.name), ['Bank Transfer', 'Cash', 'Credit', 'UPI']);
  const upi = options.find(option => option.name === 'UPI').id;
  const cash = options.find(option => option.name === 'Cash').id;
  const { option: googlePay } = await call(first, 'add_payment_option', { name: 'Google Pay', parentId: upi });
  await expectError(first, 'add_payment_option', { name: 'google pay', parentId: upi }, 'payment_name_taken');

  const input = { ...coffee, date: '2026-12-05', paymentMethodId: upi, paymentSubMethodId: googlePay.id };
  const receipts = await Promise.all([call(first, 'add_expense', input), call(second, 'add_expense', input)]);
  const { expense } = receipts[0];
  assert.deepEqual(receipts.map(receipt => receipt.replayed).sort(), [false, true]);
  assert.deepEqual(receipts[1].expense, expense);
  await expectError(first, 'add_expense', { ...input, amountPaise: 1 }, 'request_key_conflict');
  await expectError(first, 'add_expense', { ...input, requestKey: 'bad-option', paymentMethodId: cash }, 'invalid_payment_sub_method');

  const direct = await call(first, 'add_expense', { ...input, requestKey: 'coffee-2', paymentSubMethodId: null });
  assert.notEqual(direct.expense.id, expense.id);
  const { paymentMethodId: omitted, ...withoutPayment } = coffee;
  await expectError(second, 'add_expense', { ...withoutPayment, requestKey: 'coffee-3' });
  const defaulted = await call(second, 'add_expense', { ...coffee, requestKey: 'coffee-3' });
  assert.equal(defaulted.expense.date, today);
  assert.equal(defaulted.expense.paymentMethodId, null);
  await expectError(first, 'summarize_expenses', {});
  await expectError(first, 'list_expenses', { range: { period: 'custom', from: '2026-02-29', through: '2026-03-01' } });

  const { totalPaise, count, byPaymentSubMethod } = await call(second, 'summarize_expenses', { range: allDecember, paymentMethodId: upi });
  assert.equal(totalPaise, 30050);
  assert.equal(count, 2);
  assert.equal(byPaymentSubMethod[0].totalPaise, 15025);
  const { nextOffset } = await call(first, 'list_expenses', { range: allDecember, paymentMethodId: upi, limit: 1 });
  assert.equal(nextOffset, 1);

  await call(first, 'rename_payment_option', { id: googlePay.id, name: 'GPay' });
  await call(first, 'archive_payment_option', { id: upi });
  const active = await call(first, 'list_payment_options');
  assert.ok(!active.options.some(option => option.id === googlePay.id));
  await expectError(first, 'add_expense', { ...input, requestKey: 'archived' }, 'invalid_payment_method');
  const archived = await call(first, 'summarize_expenses', { range: allDecember, paymentSubMethodId: googlePay.id });
  assert.equal(archived.byPaymentSubMethod[0].name, 'GPay');
  const edited = await call(second, 'edit_expense', { id: expense.id, changes: { amountPaise: 20000 } });
  assert.equal(edited.expense.paymentSubMethodId, googlePay.id);
  assert.equal(edited.expense.amountPaise, 20000);
  const switched = await call(second, 'edit_expense', { id: expense.id, changes: { paymentMethodId: cash } });
  assert.equal(switched.expense.paymentSubMethodId, null);

  await expectError(first, 'delete_expense', { id: expense.id, confirmed: false });
  await call(first, 'delete_expense', { id: expense.id, confirmed: true });
  await expectError(second, 'get_expense', { id: expense.id }, 'expense_not_found');
  await expectError(second, 'add_expense', input, 'expense_deleted');
  await call(first, 'set_monthly_budget', { amountPaise: 2000000 });
  const budget = await call(second, 'get_monthly_budget');
  assert.equal(budget.limitPaise, 2000000);
  assert.equal(budget.month, today.slice(0, 7));
});

test('Kolkata month boundaries preserve historical budget limits', async () => {
  let now = new Date('2026-06-30T18:29:59Z');
  const ledger = new Ledger(':memory:', 'Asia/Kolkata', () => now);
  try {
    assert.equal((await ledger.getMonthlyBudget()).limitPaise, null);
    await ledger.setMonthlyBudget(2000000);
    await ledger.addExpense(coffee);
    now = new Date('2026-06-30T18:30:00Z');
    assert.equal((await ledger.getMonthlyBudget()).limitPaise, 2000000);
    await ledger.setMonthlyBudget(2500000);
    const june = await ledger.getMonthlyBudget('2026-06');
    assert.equal(june.limitPaise, 2000000);
    assert.equal(june.remainingPaise, 1984975);
    assert.equal((await ledger.getMonthlyBudget()).spentPaise, 0);
    assert.deepEqual((await ledger.addExpense(coffee)).expense.date, '2026-06-30');
    assert.deepEqual(dateRange({ period: 'this_week' }, ledger.today()), { from: '2026-06-29', through: '2026-07-01' });
    assert.deepEqual(dateRange({ period: 'last_n_days', days: 2 }, ledger.today()), { from: '2026-06-30', through: '2026-07-01' });
  } finally {
    ledger.close();
  }
});
