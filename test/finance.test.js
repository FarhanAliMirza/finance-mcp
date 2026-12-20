import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { dateRange, isCalendarDate } from '../src/dates.js';
import { Ledger, budgetPace } from '../src/ledger.js';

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
  assert.equal(tools.length, 21);
  assert.equal(tools.find(tool => tool.name === 'get_finance_ledger_skill').annotations.readOnlyHint, true);
  const skill = await first.callTool({ name: 'get_finance_ledger_skill', arguments: {} });
  const markdown = await readFile(new URL('../.agents/skills/finance-ledger/SKILL.md', import.meta.url), 'utf8');
  assert.equal(skill.content[0].text, markdown);
  assert.deepEqual(skill.structuredContent, {
    filename: 'finance-ledger/SKILL.md', markdown, sha256: createHash('sha256').update(markdown).digest('hex'),
  });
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

test('shared rules match expense dates, preserve receipts and allow one-off skips', async t => {
  const c = await connect(':memory:');
  t.after(() => c.close());
  const window = { tag: 'Delhi', from: '2025-12-10', through: '2025-12-15' };
  await expectError(c, 'create_tag_rule', { tag: 'Delhi' });
  await expectError(c, 'create_tag_rule', { ...window, through: '2025-12-09' }, 'invalid_range');
  const { id } = await call(c, 'create_tag_rule', window);
  assert.equal((await call(c, 'create_tag_rule', { ...window, tag: 'DELHI' })).id, id);
  await call(c, 'create_tag_rule', { ...window, tag: 'Work', categories: ['Food', 'Travel'] });
  const input = { ...coffee, date: window.from };
  const { expense } = await call(c, 'add_expense', input);
  assert.deepEqual(expense.automaticTags, ['Delhi', 'Work']);
  const add = async (requestKey, fields) => (await call(c, 'add_expense', { ...input, requestKey, ...fields })).expense;
  assert.deepEqual((await add('last', { date: window.through, category: 'Other' })).tags, ['Delhi']);
  assert.deepEqual((await add('late', { date: '2025-12-16' })).tags, []);
  assert.deepEqual((await add('skip', { skipAutoTags: true, tags: ['Manual'] })).tags, ['Manual']);
  await call(c, 'extend_tag_rule', { id, through: '2025-12-16' });
  assert.deepEqual((await add('extended', { date: '2025-12-16' })).tags, ['Delhi']);
  await call(c, 'remove_tag_rule', { id });
  assert.deepEqual((await call(c, 'add_expense', input)).expense, expense);
  assert.deepEqual((await add('after', {})).tags, ['Work']);
  assert.deepEqual((await call(c, 'edit_expense', { id: expense.id, changes: { date: '2026-01-01', category: 'Other' } })).expense.tags, expense.tags);
});

test('tag reports use all dates, count overlapping expenses once and preserve archived links', async t => {
  const c = await connect(':memory:');
  t.after(() => c.close());
  const input = { ...coffee, date: '2025-12-31', tags: ['Delhi', 'Friends', 'DELHI'] };
  const { expense: first } = await call(c, 'add_expense', input);
  assert.deepEqual(first.tags, ['Delhi', 'Friends']);
  assert.ok((await call(c, 'add_expense', { ...input, tags: ['friends', 'delhi'] })).replayed);
  await expectError(c, 'add_expense', { ...input, tags: ['Goa'] }, 'request_key_conflict');
  const { expense: second } = await call(c, 'add_expense', {
    ...coffee, requestKey: 'taxi', category: 'Travel', date: '2026-12-01', tags: ['delhi'],
  });
  const tags = ['Friends', 'Delhi'];
  assert.equal((await call(c, 'summarize_expenses', { tags })).totalPaise, 30050);
  assert.equal((await call(c, 'summarize_expenses', { tags, tagMatch: 'all' })).count, 1);
  assert.equal((await call(c, 'summarize_expenses', { tags, category: 'Food' })).count, 1);
  assert.equal((await call(c, 'list_expenses', { tags, range: allDecember })).expenses[0].id, second.id);
  const bulk = { expenseIds: [first.id, second.id], tags: ['Work'], action: 'add' };
  await expectError(c, 'update_expense_tags', bulk);
  await call(c, 'update_expense_tags', { ...bulk, confirmed: true });
  await call(c, 'update_expense_tags', { ...bulk, action: 'remove', confirmed: true });
  assert.equal((await call(c, 'summarize_expenses', { tags: ['Work'] })).count, 0);
  const catalog = (await call(c, 'list_tags')).tags;
  const { id } = catalog.find(t => t.name === 'Delhi');
  await call(c, 'manage_tag', { id, name: 'Delhi trip', color: '#ff1122', archived: true });
  assert.ok(!(await call(c, 'list_tags')).tags.some(t => t.id === id));
  assert.equal((await call(c, 'summarize_expenses', { tags: ['Delhi trip'] })).count, 2);
  const changes = { tags: ['Delhi trip', 'Summer'] };
  await call(c, 'edit_expense', { id: first.id, changes });
  await expectError(c, 'add_expense', { ...coffee, ...changes, requestKey: 'new' }, 'tag_archived');
  await call(c, 'manage_tag', { id, archived: false });
  const { mergedInto } = await call(c, 'manage_tag', { id: catalog.find(t => t.name === 'Work').id, mergeInto: id });
  assert.equal(mergedInto, id);
  assert.equal((await call(c, 'list_tags')).tags.find(t => t.id === id).color, '#ff1122');
  await call(c, 'delete_expense', { id: first.id, confirmed: true });
  assert.equal((await call(c, 'summarize_expenses', { tags: ['Delhi trip'] })).count, 1);
});

test('pace uses separately rounded percentages and an inclusive daily allowance', () => {
  for (const [spent, status] of [
    [13349, 'under'], [13350, 'on_track'], [16649, 'on_track'], [16650, 'slightly_ahead'],
    [18149, 'slightly_ahead'], [18150, 'too_fast'], [30000.01, 'over'],
  ]) {
    const pace = budgetPace(Math.round(spent * 100), 3000000, '2026-06-15');
    assert.equal(pace.statusKind, status);
    assert.equal(pace.daysLeft, 16);
  }
  assert.equal(budgetPace(1800000, 3000000, '2026-06-15').dailyAllowancePaise, 75000);
  assert.equal(budgetPace(1, 0, '2026-06-15').statusKind, 'over');
  assert.equal(budgetPace(0, 0, '2026-06-15').dailyAllowancePaise, 0);
  assert.equal(budgetPace(200, 100, '2026-06-15').dailyAllowancePaise, 0);
  assert.equal(budgetPace(1, 100, '2028-02-29').daysLeft, 1);
});

test('only a current budget gets a pace and future entries do not affect it', async t => {
  const ledger = new Ledger(':memory:', 'UTC', () => new Date('2026-06-15'));
  t.after(() => ledger.close());
  assert.equal((await ledger.getMonthlyBudget()).pace, undefined);
  await ledger.setMonthlyBudget(3000000);
  await ledger.addExpense({ ...coffee, date: '2026-06-16' });
  assert.equal((await ledger.getMonthlyBudget()).pace.usagePct, 0);
  assert.equal((await ledger.getMonthlyBudget('2026-07')).pace, undefined);
});

test('upgrading an existing SQLite ledger preserves expenses, budgets and retry keys', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'finance-ledger-upgrade-'));
  const path = join(directory, 'ledger.sqlite');
  let upgraded;
  t.after(async () => {
    upgraded?.close();
    await rm(path, { force: true });
    await rmdir(directory);
  });
  const original = new Ledger(path, 'UTC');
  const { expense } = await original.addExpense(coffee);
  await original.setMonthlyBudget(50000);
  original.close();
  // Recreate the pre-tag schema and receipt shape on this temporary fixture.
  const fixture = new DatabaseSync(path);
  fixture.exec(`DROP TABLE tag_rules; DROP TABLE expense_tags; DROP TABLE tags; PRAGMA user_version = 1;
    UPDATE expense_requests SET receipt = json_remove(receipt, '$.tags')`);
  fixture.close();
  upgraded = new Ledger(path, 'UTC');
  assert.equal((await upgraded.addExpense(coffee)).replayed, true);
  assert.equal((await upgraded.getMonthlyBudget()).remainingPaise, 34975);
  assert.deepEqual((await upgraded.getExpense(expense.id)).expense.tags, []);
  assert.deepEqual((await upgraded.editExpense(expense.id, { tags: ['Delhi'] })).expense.tags, ['Delhi']);
});
