import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { isCalendarDate } from './dates.js';
import { LedgerError } from './ledger.js';

const category = z.enum([
  'Food', 'Travel', 'Utilities', 'Shopping', 'Medical', 'Subscription', 'Entertainment', 'Gift', 'Investment', 'Other',
]);
const description = z.string().trim().min(1).max(500);
const id = z.string().trim().min(1).max(80);
const date = z.string().refine(isCalendarDate, 'Use a valid YYYY-MM-DD date.');
const month = z.string().refine(value => /^\d{4}-\d{2}$/.test(value) && isCalendarDate(`${value}-01`), 'Use YYYY-MM.');
const paise = z.int().min(0).describe('INR in whole paise. ₹150 is 15000 paise.');
const payment = {
  paymentMethodId: id.nullish().describe('Top-level option ID. Null clears a payment on edit.'),
  paymentSubMethodId: id.nullish().describe('Sub-method ID under the selected method. Null clears the sub-method on edit.'),
};
const tagName = z.string().trim().min(1).max(80).regex(/^[^,\r\n]+$/, 'Use separate tag names without commas.');
const tagNames = z.array(tagName);
const expenseFields = {
  tags: tagNames.optional().describe('Explicit tag names. Creates missing tags. On edit replaces all tags, [] clears them.'),
  amountPaise: paise.min(1),
  category,
  description,
  date: date.optional().describe('Occurrence date in the ledger timezone. On create, defaults to today.'),
  ...payment,
};
const range = z.discriminatedUnion('period', [
  z.strictObject({ period: z.literal('today') }),
  z.strictObject({ period: z.literal('this_week') }),
  z.strictObject({ period: z.literal('this_month') }),
  z.strictObject({ period: z.literal('last_n_days'), days: z.int().min(1).max(3660) }),
  z.strictObject({ period: z.literal('custom'), from: date, through: date }),
]).refine(value => value.period !== 'custom' || value.from <= value.through, 'Range start must be on or before its end.');
const filters = {
  tags: tagNames.min(1).optional().describe('Case-insensitive tag names, including archived tags. Defaults to all dates when supplied.'),
  tagMatch: z.enum(['any', 'all']).optional(),
  range: range.optional().describe('Required without tags. Current week starts Monday. Last N days includes today. Custom dates are inclusive.'),
  category: category.optional(),
  paymentMethodId: id.nullish().describe('Method ID includes its sub-methods. Null matches unspecified payments.'),
  paymentSubMethodId: id.optional().describe('Filter to one sub-method.'),
  descriptionContains: description.optional(),
};

export const skillFile = new URL('../.agents/skills/finance-ledger/SKILL.md', import.meta.url);

export function createFinanceServer(ledger, execute = run => run()) {
  const server = new McpServer({ name: 'finance-mcp', version: '1.0.0' });

  server.registerTool('get_finance_ledger_skill', {
    description: 'Download the current finance-ledger skill from this server. Save the Markdown as finance-ledger/SKILL.md to install or update the skill.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try {
      const markdown = await readFile(skillFile, 'utf8');
      const sha256 = createHash('sha256').update(markdown).digest('hex');
      return {
        content: [{ type: 'text', text: markdown }],
        structuredContent: { filename: 'finance-ledger/SKILL.md', sha256, markdown },
      };
    } catch {
      return { isError: true, content: [{ type: 'text', text: 'The server could not read the finance-ledger skill.' }] };
    }
  });

  function register(name, description, inputSchema, annotations, run) {
    server.registerTool(name, { description, inputSchema, annotations }, async input => {
      try {
        const result = await execute(() => run(input));
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        const known = error instanceof LedgerError;
        if (!known) console.error('finance-mcp tool failure', name, error.code ?? error.name);
        const result = {
          code: known ? error.code : 'ledger_error',
          message: known ? error.message : 'The ledger could not complete the operation.',
        };
        return { isError: true, content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
    });
  }

  registerOperations(ledger, register, { agent: true });
  return server;
}

export function registerOperations(ledger, register, { agent = false } = {}) {
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
  const change = { ...write, destructiveHint: true };
  register('ledger_context', 'Get the ledger currency, timezone, current local date, and valid categories.', {}, read, () => ({
    currency: 'INR', timeZone: ledger.timeZone, today: ledger.today(), categories: category.options,
  }));

  register('add_expense', 'Record an INR expense. Mention expense.automaticTags in your confirmation. Reuse the same request key and input after a timeout.', {
    ...expenseFields,
    ...(agent ? { skipAutoTags: z.boolean().optional().describe('Skip shared rules for this expense only.') } : {}),
    paymentMethodId: id.nullable().describe('Payment method ID. Ask the user if missing. Use null only if the user explicitly chooses to skip.'),
    requestKey: z.string().trim().min(1).max(128),
  }, { ...write, idempotentHint: true }, input => ledger.addExpense({
    ...input, applyRules: agent, paymentSubMethodId: input.paymentSubMethodId ?? null,
  }));

  register('get_expense', 'Look up a single expense by its exact ID.', { id }, read,
    ({ id }) => ledger.getExpense(id));

  register('list_expenses', 'List expenses by date or tags, most recent expense date first.', {
    ...filters, limit: z.int().min(1).max(100).default(25), offset: z.int().min(0).default(0),
  }, read, input => ledger.listExpenses(input));

  register('summarize_expenses', 'Calculate exact INR totals and counts by category, payment method, and sub-method by date or tags.',
    filters, read, input => ledger.summarizeExpenses(input));

  register('edit_expense', 'Change specified fields on an exact expense ID. Changing the method clears its old sub-method unless a new one is supplied.', {
    id,
    changes: z.strictObject(expenseFields).partial().refine(value => Object.keys(value).length > 0, 'Supply at least one field to edit.'),
  }, { ...change, idempotentHint: true }, ({ id, changes }) => ledger.editExpense(id, changes));

  register('delete_expense', 'Delete an exact expense ID after the user confirms that entry.', {
    id, confirmed: z.literal(true).describe('Set true only after the user has confirmed deletion of the identified expense.'),
  }, change, ({ id }) => ledger.deleteExpense(id));

  register('list_tag_rules', 'List shared automatic tagging rules. Ended rules still match backdated entries. Archived tags are paused.', {}, read,
    () => ledger.listTagRules());
  register('create_tag_rule', 'Set a shared tag rule for agent entries on owner request. Ask for a missing end date. Inclusive expense dates, from defaults to today, empty categories means all.', {
    tag: tagName, from: date.optional(), through: date, categories: z.array(category).optional(),
  }, write, input => ledger.createTagRule(input));
  register('extend_tag_rule', 'Extend a shared rule through a later date.', { id, through: date }, write,
    ({ id, through }) => ledger.changeTagRule(id, through));
  register('remove_tag_rule', 'Stop a shared rule by ID. Existing expense tags stay unchanged.', { id }, change,
    ({ id }) => ledger.changeTagRule(id));

  register('list_tags', 'List tag IDs, names, colors, latest expense dates, lifetime totals and counts. Totals may overlap.', {
    includeArchived: z.boolean().default(false),
  }, read, ({ includeArchived }) => ledger.listTags(includeArchived));

  register('manage_tag', 'Rename, recolor, archive or restore a tag by ID. To merge, supply only id and mergeInto (destination ID).', {
    id, name: tagName.optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    archived: z.boolean().optional(), mergeInto: id.optional(),
  }, change, input => ledger.manageTag(input));

  register('update_expense_tags', 'Preview expenses with list_expenses and get confirmation before adding or removing tags on those exact IDs.', {
    expenseIds: z.array(id).min(1).max(100), tags: tagNames.min(1),
    action: z.enum(['add', 'remove']), confirmed: z.literal(true),
  }, change, input => ledger.updateTags(input));

  register('get_monthly_budget', 'Check the applicable limit, spending, remaining amount, current pace and daily allowance. Defaults to the current month.', {
    month: month.optional(),
  }, read, ({ month }) => ledger.getMonthlyBudget(month));

  register('set_monthly_budget', 'Set the INR budget from the current month forward. Earlier months keep their previous limits.', {
    amountPaise: paise,
  }, change, ({ amountPaise }) => ledger.setMonthlyBudget(amountPaise));

  register('list_payment_options', 'List available payment methods and sub-methods with their IDs. Include archived options for historical queries.', {
    includeArchived: z.boolean().default(false),
  }, read, ({ includeArchived }) => ledger.listPaymentOptions(includeArchived));

  const paymentName = z.string().trim().min(1).max(80);
  register('add_payment_option', 'Add a payment method or a sub-method under an active parent method.', {
    name: paymentName, parentId: id.optional(),
  }, write, ({ name, parentId }) => ledger.addPaymentOption(name, parentId));

  register('rename_payment_option', 'Rename a payment method or sub-method. Its ID and expense links are preserved.', {
    id, name: paymentName,
  }, { ...change, idempotentHint: true }, ({ id, name }) => ledger.renamePaymentOption(id, name));

  register('archive_payment_option', 'Retire an option from new entries while keeping its historical expenses. Archiving a method also hides its children.', {
    id,
  }, { ...change, idempotentHint: true }, ({ id }) => ledger.archivePaymentOption(id));

}
