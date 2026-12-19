import { Router } from 'express';
import { z } from 'zod';
import { registerOperations } from '../finance-tools.js';
import { DashboardLedger } from './database.js';

export function ledgerRoutes(pool) {
  const router = Router();
  function route(method, path, name, input = req => req.body) {
    router[method](path, async (req, res) => {
      if (method !== 'get' && !req.is('application/json')) return res.sendStatus(415);
      const ledger = new DashboardLedger(pool, res.locals.accountId);
      const operations = new Map();
      registerOperations(ledger, (key, description, schema, annotations, run) => {
        operations.set(key, { schema, run });
      });
      const { schema, run } = operations.get(name);
      const parsed = z.strictObject(schema).safeParse(input(req));
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return res.status(400).json({ message: issue.message, field: issue.path.join('.') });
      }
      res.json(await ledger.execute(async () => {
        const result = await run(parsed.data);
        if (name === 'summarize_expenses' && req.query.daily === 'true') {
          result.daily = await ledger.dailySpending(parsed.data);
        }
        return result;
      }));
    });
  }
  const withId = req => ({ ...req.body, id: req.params.id });
  route('get', '/context', 'ledger_context', () => ({}));
  route('post', '/expenses/query', 'list_expenses');
  route('post', '/expenses/summary', 'summarize_expenses');
  route('post', '/expenses', 'add_expense');
  route('get', '/expenses/:id', 'get_expense', req => req.params);
  route('patch', '/expenses/:id', 'edit_expense', withId);
  route('post', '/expenses/:id/delete', 'delete_expense', withId);
  route('get', '/rules', 'list_tag_rules', () => ({}));
  route('post', '/rules', 'create_tag_rule');
  route('patch', '/rules/:id', 'extend_tag_rule', withId);
  route('post', '/rules/:id/remove', 'remove_tag_rule', withId);
  route('get', '/tags', 'list_tags', req => ({ includeArchived: req.query.includeArchived === 'true' }));
  route('patch', '/tags/:id', 'manage_tag', withId);
  route('post', '/expenses/tags', 'update_expense_tags');
  route('get', '/budget', 'get_monthly_budget', req => req.query);
  route('put', '/budget', 'set_monthly_budget');
  route('get', '/payment-options', 'list_payment_options', req => ({
    includeArchived: req.query.includeArchived === 'true',
  }));
  route('post', '/payment-options', 'add_payment_option');
  route('patch', '/payment-options/:id', 'rename_payment_option', withId);
  route('post', '/payment-options/:id/archive', 'archive_payment_option', withId);
  return router;
}
