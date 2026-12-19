import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dateRange, localCalendar } from './dates.js';

export const INITIAL_METHODS = ['Cash', 'Credit', 'UPI', 'Bank Transfer'];

const EXPENSE_FIELDS = `id, amount_paise AS "amountPaise", category, description,
  expense_date AS date, payment_method_id AS "paymentMethodId",
  payment_sub_method_id AS "paymentSubMethodId"`;

export class LedgerError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function nameKey(name) {
  return name.normalize('NFKC').toLowerCase();
}

export class LedgerStore {
  constructor(db, timeZone, clock = () => new Date(), budgetConflictTarget = 'effective_month') {
    this.db = db;
    this.budgetConflictTarget = budgetConflictTarget;
    this.timeZone = timeZone;
    this.today = localCalendar(timeZone, clock);
  }

  async listTagRules() {
    const rows = await this.db.prepare(`
      SELECT r.id, t.name AS tag, t.color, t.archived, r.starts AS "from", r.ends AS "through", r.categories
      FROM tag_rules r JOIN tags t ON t.id = r.tag_id
      ORDER BY r.ends DESC, t.name_key, r.id
    `).all();
    return { rules: rows.map(r => ({ ...r, archived: Boolean(r.archived), categories: JSON.parse(r.categories) })) };
  }

  async createTagRule({ tag, from = this.today(), through, categories = [] }) {
    if (through < from) throw new LedgerError('invalid_range', 'End date must be on or after the start date.');
    return this.transaction(async () => {
      const target = await this.ensureTag(tag);
      if (target.archived) throw new LedgerError('tag_archived', 'Restore the archived tag before using it.');
      const scope = JSON.stringify([...new Set(categories)].sort());
      const existing = await this.db.prepare(`SELECT id FROM tag_rules
        WHERE tag_id = ? AND starts = ? AND ends = ? AND categories = ?`).get(target.id, from, through, scope);
      if (existing) return existing;
      const id = randomUUID();
      await this.db.prepare('INSERT INTO tag_rules (id, tag_id, starts, ends, categories) VALUES (?, ?, ?, ?, ?)')
        .run(id, target.id, from, through, scope);
      return { id };
    });
  }

  async changeTagRule(id, through) {
    return this.transaction(async () => {
      const rule = await this.db.prepare('SELECT ends FROM tag_rules WHERE id = ?').get(id);
      if (!rule) throw new LedgerError('rule_not_found', 'Rule does not exist.');
      if (through) {
        if (through <= rule.ends) throw new LedgerError('invalid_range', 'Choose a later end date.');
        await this.db.prepare('UPDATE tag_rules SET ends = ? WHERE id = ?').run(through, id);
        return { id, through };
      }
      await this.db.prepare('DELETE FROM tag_rules WHERE id = ?').run(id);
      return { removedId: id };
    });
  }

  async ensureTag(name) {
    const key = nameKey(name);
    const tag = await this.db.prepare('SELECT id, archived FROM tags WHERE name_key = ?').get(key);
    if (tag) return tag;
    const id = randomUUID();
    const colors = ['#3870c4', '#a65420', '#187b68', '#8357ba', '#bd486e', '#48802d'];
    const color = colors[parseInt(id.slice(0, 4), 16) % colors.length];
    await this.db.prepare('INSERT INTO tags (id, name, name_key, color) VALUES (?, ?, ?, ?)').run(id, name, key, color);
    return { id };
  }

  async listTags(includeArchived = false) {
    const today = this.today();
    const rows = await this.db.prepare(`
      SELECT t.id, t.name, t.color, t.archived, count(e.id) AS count,
        coalesce(sum(e.amount_paise), 0) AS "totalPaise",
        max(CASE WHEN e.expense_date <= ? THEN e.expense_date END) AS "lastUsed"
      FROM tags t LEFT JOIN expense_tags x ON x.tag_id = t.id
      LEFT JOIN expenses e ON e.id = x.expense_id
      WHERE t.archived = 0 OR ? = 1
      GROUP BY t.id, t.name, t.color, t.archived, t.name_key
      ORDER BY "lastUsed" DESC NULLS LAST, t.name_key
    `).all(today, Number(includeArchived));
    return { tags: rows.map(row => {
      if (!Number.isSafeInteger(row.totalPaise)) throw new LedgerError('total_out_of_range', 'Tag total exceeds the supported range.');
      return { ...row, archived: Boolean(row.archived) };
    }) };
  }

  async attachTags(expenses) {
    if (!expenses.length) return expenses;
    const byId = new Map(expenses.map(e => [e.id, e]));
    for (const e of expenses) e.tags = [];
    const rows = await this.db.prepare(`
      SELECT x.expense_id, t.name FROM expense_tags x JOIN tags t ON t.id = x.tag_id
      WHERE x.expense_id IN (${expenses.map(() => '?')}) ORDER BY t.name_key
    `).all(...byId.keys());
    for (const row of rows) byId.get(row.expense_id).tags.push(row.name);
    return expenses;
  }

  async updateTags({ expenseIds, tags, action }) {
    return this.transaction(async () => {
      const ids = [...new Set(expenseIds)];
      const slots = ids.map(() => '?').join(',');
      const { count } = await this.db.prepare(`SELECT count(*) AS count FROM expenses WHERE id IN (${slots})`).get(...ids);
      if (count !== ids.length) throw new LedgerError('expense_not_found', 'Review the selection again. An expense is missing.');
      await this.writeTags(ids, tags, action);
      return { count };
    });
  }

  async writeTags(ids, names, action) {
    const slots = ids.map(() => '?').join(',');
    const keep = [];
    for (const name of names) {
      if (action === 'remove') {
        const tag = await this.db.prepare('SELECT id FROM tags WHERE name_key = ?').get(nameKey(name));
        if (tag) await this.db.prepare(`DELETE FROM expense_tags WHERE tag_id = ? AND expense_id IN (${slots})`).run(tag.id, ...ids);
        continue;
      }
      const { id, archived } = await this.ensureTag(name);
      if (archived) {
        // A replacement can retain an archived link, but cannot create one.
        if (action !== 'replace' || !await this.db.prepare('SELECT 1 FROM expense_tags WHERE expense_id = ? AND tag_id = ?').get(ids[0], id)) {
          throw new LedgerError('tag_archived', 'Restore the archived tag before using it.');
        }
      } else {
        await this.db.prepare(`INSERT INTO expense_tags (expense_id, tag_id)
          SELECT id, ? FROM expenses WHERE id IN (${slots}) ON CONFLICT DO NOTHING`).run(id, ...ids);
      }
      keep.push(id);
    }
    if (action === 'replace') {
      const except = keep.length ? ` AND tag_id NOT IN (${keep.map(() => '?')})` : '';
      await this.db.prepare('DELETE FROM expense_tags WHERE expense_id = ?' + except).run(ids[0], ...keep);
    }
  }

  async manageTag({ id, name, color, archived, mergeInto }) {
    return this.transaction(async () => {
      const tag = await this.db.prepare('SELECT * FROM tags WHERE id = ?').get(id);
      if (!tag) throw new LedgerError('tag_not_found', 'Tag does not exist.');
      if (mergeInto) {
        if (mergeInto === id || name || color || archived !== undefined ||
            !await this.db.prepare('SELECT id FROM tags WHERE id = ? AND archived = 0').get(mergeInto)) {
          throw new LedgerError('invalid_merge', 'Choose a different active tag and merge separately from edits.');
        }
        await this.db.prepare(`INSERT INTO expense_tags (expense_id, tag_id)
          SELECT expense_id, ? FROM expense_tags WHERE tag_id = ? ON CONFLICT DO NOTHING`).run(mergeInto, id);
        await this.db.prepare('UPDATE tag_rules SET tag_id = ? WHERE tag_id = ?').run(mergeInto, id);
        await this.db.prepare('DELETE FROM tags WHERE id = ?').run(id);
        return { mergedInto: mergeInto };
      }
      const key = nameKey(name ?? tag.name);
      if (await this.db.prepare('SELECT id FROM tags WHERE name_key = ? AND id <> ?').get(key, id)) {
        throw new LedgerError('tag_name_taken', 'That name is in use. Merge the tags or choose another name.');
      }
      await this.db.prepare('UPDATE tags SET name = ?, name_key = ?, color = ?, archived = ? WHERE id = ?')
        .run(name ?? tag.name, key, color ?? tag.color, Number(archived ?? tag.archived), id);
      return { id, name: name ?? tag.name, color: color ?? tag.color, archived: Boolean(archived ?? tag.archived) };
    });
  }

  async paymentOption(id) {
    const option = await this.db.prepare(`
      SELECT item.id, item.parent_id AS "parentId", item.name,
        (item.archived = 1 OR coalesce(parent.archived, 0) = 1) AS archived
      FROM payment_options item LEFT JOIN payment_options parent ON parent.id = item.parent_id
      WHERE item.id = ?
    `).get(id);
    if (!option) throw new LedgerError('payment_option_not_found', 'Payment option does not exist.');
    return { ...option, archived: Boolean(option.archived) };
  }

  async listPaymentOptions(includeArchived) {
    const options = await this.db.prepare(`
      SELECT item.id, item.parent_id AS "parentId", item.name,
        (item.archived = 1 OR coalesce(parent.archived, 0) = 1) AS archived
      FROM payment_options item LEFT JOIN payment_options parent ON parent.id = item.parent_id
      WHERE ? = 1 OR (item.archived = 0 AND coalesce(parent.archived, 0) = 0)
      ORDER BY coalesce(parent.name_key, item.name_key), item.parent_id IS NOT NULL, item.name_key
    `).all(Number(includeArchived));
    return { options: options.map(option => ({ ...option, archived: Boolean(option.archived) })) };
  }

  async ensureAvailableName(name, parentId, excludeId = '') {
    const duplicate = await this.db.prepare(`
      SELECT id FROM payment_options WHERE parent_id IS NOT DISTINCT FROM ? AND name_key = ? AND id <> ?
    `).get(parentId, nameKey(name), excludeId);
    if (duplicate) throw new LedgerError('payment_name_taken', 'That name is already used at this payment level.');
  }

  async addPaymentOption(name, parentId = null) {
    return this.transaction(async () => {
      if (parentId) {
        const parent = await this.paymentOption(parentId);
        if (parent.parentId || parent.archived) {
          throw new LedgerError('invalid_payment_parent', 'Choose an active top-level payment method.');
        }
      }
      await this.ensureAvailableName(name, parentId);
      const id = randomUUID();
      await this.db.prepare('INSERT INTO payment_options (id, parent_id, name, name_key) VALUES (?, ?, ?, ?)')
        .run(id, parentId, name, nameKey(name));
      return { option: await this.paymentOption(id) };
    });
  }

  async renamePaymentOption(id, name) {
    return this.transaction(async () => {
      const option = await this.paymentOption(id);
      await this.ensureAvailableName(name, option.parentId, id);
      await this.db.prepare('UPDATE payment_options SET name = ?, name_key = ? WHERE id = ?').run(name, nameKey(name), id);
      return { option: await this.paymentOption(id) };
    });
  }

  async archivePaymentOption(id) {
    return this.transaction(async () => {
      await this.paymentOption(id);
      await this.db.prepare('UPDATE payment_options SET archived = 1 WHERE id = ?').run(id);
      return { option: await this.paymentOption(id) };
    });
  }

  async validatePayment(methodId, subMethodId, allowArchived = false) {
    if (methodId) {
      const method = await this.paymentOption(methodId);
      if (method.parentId || (!allowArchived && method.archived)) {
        throw new LedgerError('invalid_payment_method', 'Choose a top-level payment method available for this operation.');
      }
    }
    if (subMethodId) {
      const subMethod = await this.paymentOption(subMethodId);
      if (!methodId || subMethod.parentId !== methodId || (!allowArchived && subMethod.archived)) {
        throw new LedgerError('invalid_payment_sub_method', 'Choose an available sub-method under the selected method.');
      }
    }
  }

  async addExpense({ applyRules = false, skipAutoTags = false, tags = [], requestKey, amountPaise, category, description, date, paymentMethodId = null, paymentSubMethodId = null }) {
    const hash = createHash('sha256')
      .update(JSON.stringify([amountPaise, category, description, date ?? null, paymentMethodId, paymentSubMethodId,
        ...new Set(tags.map(nameKey).sort()), ...(skipAutoTags ? [true] : [])]))
      .digest('hex');

    return this.transaction(async () => {
      const previous = await this.db.prepare('SELECT payload_hash, receipt FROM expense_requests WHERE request_key = ?')
        .get(requestKey);
      if (previous) {
        if (previous.payload_hash !== hash) {
          throw new LedgerError('request_key_conflict', 'This request key was already used with different expense details.');
        }
        if (previous.receipt === null) {
          throw new LedgerError('expense_deleted', 'This request already saved an expense that was later deleted.');
        }
        return { expense: JSON.parse(previous.receipt), replayed: true };
      }

      date ??= this.today();
      const automaticTags = new Set();
      if (applyRules && !skipAutoTags) {
        const explicit = new Set(tags.map(nameKey));
        for (const rule of (await this.listTagRules()).rules) {
          if (!rule.archived && rule.from <= date && date <= rule.through &&
              (!rule.categories.length || rule.categories.includes(category)) && !explicit.has(nameKey(rule.tag))) {
            automaticTags.add(rule.tag);
          }
        }
      }
      await this.validatePayment(paymentMethodId, paymentSubMethodId);
      const id = randomUUID();
      await this.db.prepare(`
        INSERT INTO expenses (id, amount_paise, category, description, expense_date, payment_method_id, payment_sub_method_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, amountPaise, category, description, date, paymentMethodId, paymentSubMethodId);
      if (tags.length || automaticTags.size) await this.writeTags([id], [...tags, ...automaticTags], 'add');
      const { expense } = await this.getExpense(id);
      if (automaticTags.size) expense.automaticTags = [...automaticTags];
      await this.db.prepare('INSERT INTO expense_requests (request_key, payload_hash, expense_id, receipt) VALUES (?, ?, ?, ?)')
        .run(requestKey, hash, id, JSON.stringify(expense));
      return { expense, replayed: false };
    });
  }

  async getExpense(id) {
    const expense = await this.db.prepare(`SELECT ${EXPENSE_FIELDS} FROM expenses WHERE id = ?`).get(id);
    if (!expense) throw new LedgerError('expense_not_found', 'Expense does not exist.');
    await this.attachTags([expense]);
    return { expense };
  }

  async editExpense(id, changes) {
    return this.transaction(async () => {
      const { expense: previous } = await this.getExpense(id);
      const next = { ...previous, ...changes };
      if (next.paymentMethodId !== previous.paymentMethodId && changes.paymentSubMethodId === undefined) {
        next.paymentSubMethodId = null;
      }
      if (next.paymentMethodId !== previous.paymentMethodId || next.paymentSubMethodId !== previous.paymentSubMethodId) {
        await this.validatePayment(next.paymentMethodId, next.paymentSubMethodId);
      }
      await this.db.prepare(`
        UPDATE expenses SET amount_paise = ?, category = ?, description = ?, expense_date = ?,
          payment_method_id = ?, payment_sub_method_id = ? WHERE id = ?
      `).run(next.amountPaise, next.category, next.description, next.date, next.paymentMethodId, next.paymentSubMethodId, id);
      if (changes.tags) await this.writeTags([id], changes.tags, 'replace');
      return this.getExpense(id);
    });
  }

  async deleteExpense(id) {
    return this.transaction(async () => {
      const { changes } = await this.db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
      if (changes === 0) throw new LedgerError('expense_not_found', 'Expense does not exist.');
      await this.db.prepare('UPDATE expense_requests SET receipt = NULL WHERE expense_id = ?').run(id);
      return { deletedId: id };
    });
  }

  async expenseQuery({ range, tags = [], tagMatch = 'any', category, paymentMethodId, paymentSubMethodId, descriptionContains }) {
    if (!range && !tags.length) throw new LedgerError('range_required', 'Supply a date range or at least one tag.');
    const window = range ? dateRange(range, this.today()) : { from: '0001-01-01', through: '9999-12-31' };
    const conditions = ['expense_date BETWEEN ? AND ?'];
    const values = [window.from, window.through];

    if (tags.length) {
      const keys = [...new Set(tags.map(nameKey))];
      conditions.push(`id IN (SELECT x.expense_id FROM expense_tags x JOIN tags t ON t.id = x.tag_id
        WHERE t.name_key IN (${keys.map(() => '?')}) GROUP BY x.expense_id HAVING count(*) >= ?)`);
      values.push(...keys, tagMatch === 'all' ? keys.length : 1);
    }
    if (paymentSubMethodId !== undefined) {
      const option = await this.paymentOption(paymentSubMethodId);
      await this.validatePayment(paymentMethodId ?? option.parentId, paymentSubMethodId, true);
    } else if (paymentMethodId) {
      await this.validatePayment(paymentMethodId, null, true);
    }
    if (paymentMethodId === null && paymentSubMethodId !== undefined) {
      throw new LedgerError('invalid_payment_filter', 'Unspecified payments cannot have a sub-method.');
    }

    for (const [column, value] of [
      ['category', category], ['payment_method_id', paymentMethodId], ['payment_sub_method_id', paymentSubMethodId],
    ]) {
      if (value === undefined) continue;
      conditions.push(`${column} IS NOT DISTINCT FROM ?`);
      values.push(value);
    }
    if (descriptionContains !== undefined) {
      conditions.push('instr(lower(description), lower(?)) > 0');
      values.push(descriptionContains);
    }
    return { window, where: conditions.join(' AND '), values };
  }

  async listExpenses({ limit, offset, ...filters }) {
    const { window, where, values } = await this.expenseQuery(filters);
    const rows = await this.db.prepare(`
      SELECT ${EXPENSE_FIELDS} FROM expenses WHERE ${where}
      ORDER BY expense_date DESC, id DESC LIMIT ? OFFSET ?
    `).all(...values, limit + 1, offset);
    return { ...window, expenses: await this.attachTags(rows.slice(0, limit)), nextOffset: rows.length > limit ? offset + limit : null };
  }

  async summarizeExpenses(filters) {
    const { window, where, values } = await this.expenseQuery(filters);
    const rows = await this.db.prepare(`
      SELECT category, payment_method_id AS "paymentMethodId", payment_sub_method_id AS "paymentSubMethodId",
        sum(amount_paise) AS "totalPaise", count(*) AS count
      FROM expenses WHERE ${where} GROUP BY category, payment_method_id, payment_sub_method_id
      ORDER BY category, payment_method_id, payment_sub_method_id
    `).all(...values);

    const total = { totalPaise: 0, count: 0 };
    const categories = new Map();
    const methods = new Map();
    const subMethods = new Map();
    for (const row of rows) {
      addTotals(total, row);
      addBreakdown(categories, row.category, { category: row.category }, row);
      addBreakdown(methods, row.paymentMethodId, { paymentMethodId: row.paymentMethodId }, row);
      if (row.paymentSubMethodId) {
        addBreakdown(subMethods, row.paymentSubMethodId, {
          paymentMethodId: row.paymentMethodId, paymentSubMethodId: row.paymentSubMethodId,
        }, row);
      }
    }
    const catalog = new Map((await this.listPaymentOptions(true)).options.map(option => [option.id, option.name]));
    return {
      ...window, ...total,
      byCategory: [...categories.values()],
      byPaymentMethod: [...methods.values()].map(row => ({ ...row, name: catalog.get(row.paymentMethodId) ?? 'Unspecified' })),
      byPaymentSubMethod: [...subMethods.values()].map(row => ({ ...row, name: catalog.get(row.paymentSubMethodId) })),
    };
  }

  async setMonthlyBudget(amountPaise) {
    const today = this.today();
    const month = today.slice(0, 7);
    return this.transaction(async () => {
      await this.db.prepare(`
        INSERT INTO budgets (effective_month, amount_paise) VALUES (?, ?)
        ON CONFLICT (${this.budgetConflictTarget}) DO UPDATE SET amount_paise = excluded.amount_paise
      `).run(month, amountPaise);
      return this.getMonthlyBudget(month, today);
    });
  }

  async getMonthlyBudget(month, today = this.today()) {
    const currentMonth = today.slice(0, 7);
    const selectedMonth = month ?? currentMonth;
    const budget = await this.db.prepare(`
      SELECT effective_month AS "effectiveMonth", amount_paise AS "limitPaise"
      FROM budgets WHERE effective_month <= ? ORDER BY effective_month DESC LIMIT 1
    `).get(selectedMonth);
    const through = selectedMonth === currentMonth ? today : `${selectedMonth}-31`;
    const { spentPaise } = await this.db.prepare(`
      SELECT coalesce(sum(amount_paise), 0) AS "spentPaise" FROM expenses WHERE expense_date BETWEEN ? AND ?
    `).get(`${selectedMonth}-01`, through);
    return {
      month: selectedMonth,
      effectiveMonth: budget?.effectiveMonth ?? null,
      limitPaise: budget?.limitPaise ?? null,
      spentPaise,
      ...(budget && selectedMonth === currentMonth ? { pace: budgetPace(spentPaise, budget.limitPaise, today) } : {}),
      remainingPaise: budget ? budget.limitPaise - spentPaise : null,
    };
  }
}

const ON_TRACK_SLACK_PCT = 5;
const SLIGHTLY_AHEAD_MAX_PCT = 10;
const messages = {
  under: "You're comfortably within budget.",
  on_track: "You're right on track.",
  slightly_ahead: "You're a little ahead of pace. A few lighter days could help.",
  too_fast: "You're spending faster than planned. Try easing up for a few days.",
  over: "You've gone over budget. Keep an eye on spending for the rest of the month.",
};

export function budgetPace(spent, limit, today) {
  const end = new Date(today + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const day = Number(today.slice(-2));
  const daysLeft = end.getUTCDate() - day + 1;
  const expectedPct = Math.round(day / end.getUTCDate() * 100);
  const usagePct = limit ? Math.round(spent / limit * 100) : spent ? 100 : 0;
  const gapPct = usagePct - expectedPct;
  let statusKind = 'on_track';
  if (spent > limit) statusKind = 'over';
  else if (gapPct > SLIGHTLY_AHEAD_MAX_PCT) statusKind = 'too_fast';
  else if (gapPct > ON_TRACK_SLACK_PCT) statusKind = 'slightly_ahead';
  else if (gapPct < -ON_TRACK_SLACK_PCT) statusKind = 'under';
  const message = spent === limit ? 'You have used your full budget for this month.' : messages[statusKind];
  return { statusKind, usagePct, expectedPct, gapPct, daysLeft, message,
    dailyAllowancePaise: Math.max(0, Math.floor((limit - spent) / daysLeft)) };
}

function addTotals(target, row) {
  target.totalPaise += row.totalPaise;
  target.count += row.count;
  if (!Number.isSafeInteger(target.totalPaise)) {
    throw new LedgerError('total_out_of_range', 'The total exceeds the supported range. Narrow the date range.');
  }
}

function addBreakdown(map, key, fields, row) {
  if (!map.has(key)) map.set(key, { ...fields, totalPaise: 0, count: 0 });
  addTotals(map.get(key), row);
}

export class Ledger extends LedgerStore {
  constructor(path, timeZone, clock = () => new Date()) {
    const db = new DatabaseSync(path);
    super(db, timeZone, clock);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');

    try {
      this.initializeTransaction(() => {
        const { user_version: version } = this.db.prepare('PRAGMA user_version').get();
        if (version === 0) this.initialize();
        if (version < 2) this.db.exec(`
          CREATE TABLE tags (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
            color TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
          ) STRICT;
          CREATE TABLE expense_tags (
            expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
            tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY (expense_id, tag_id)
          ) STRICT;
          CREATE INDEX expenses_by_tag ON expense_tags (tag_id, expense_id);
          PRAGMA user_version = 2;
        `);
        if (version < 3) this.db.exec(`
          CREATE TABLE tag_rules (
            id TEXT PRIMARY KEY, tag_id TEXT NOT NULL REFERENCES tags(id),
            starts TEXT NOT NULL, ends TEXT NOT NULL CHECK (ends >= starts), categories TEXT NOT NULL
          ) STRICT;
          PRAGMA user_version = 3;
        `);
        if (version > 3) throw new Error('The ledger requires a newer finance-mcp version.');
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  initialize() {
    this.db.exec(`
      CREATE TABLE payment_options (
        id TEXT PRIMARY KEY,
        parent_id TEXT REFERENCES payment_options(id),
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
        UNIQUE (id, parent_id)
      ) STRICT;
      CREATE UNIQUE INDEX payment_option_name ON payment_options (coalesce(parent_id, ''), name_key);

      CREATE TABLE expenses (
        id TEXT PRIMARY KEY,
        amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        expense_date TEXT NOT NULL,
        payment_method_id TEXT REFERENCES payment_options(id),
        payment_sub_method_id TEXT,
        CHECK (payment_sub_method_id IS NULL OR payment_method_id IS NOT NULL),
        FOREIGN KEY (payment_sub_method_id, payment_method_id) REFERENCES payment_options(id, parent_id)
      ) STRICT;
      CREATE INDEX expenses_by_date ON expenses (expense_date DESC, id DESC);

      CREATE TABLE expense_requests (
        request_key TEXT PRIMARY KEY,
        payload_hash TEXT NOT NULL,
        expense_id TEXT NOT NULL UNIQUE,
        receipt TEXT
      ) STRICT;

      CREATE TABLE budgets (
        effective_month TEXT PRIMARY KEY,
        amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0)
      ) STRICT;

      PRAGMA user_version = 1;
    `);
    const insert = this.db.prepare('INSERT INTO payment_options (id, name, name_key) VALUES (?, ?, ?)');
    for (const name of INITIAL_METHODS) insert.run(name.toLowerCase().replaceAll(' ', '-'), name, nameKey(name));
  }

  close() {
    this.db.close();
  }

  initializeTransaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
