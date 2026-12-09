import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dateRange, localCalendar } from './dates.js';

const INITIAL_METHODS = ['Cash', 'Credit', 'UPI', 'Bank Transfer'];

const EXPENSE_FIELDS = `id, amount_paise AS amountPaise, category, description,
  expense_date AS date, payment_method_id AS paymentMethodId,
  payment_sub_method_id AS paymentSubMethodId`;

export class LedgerError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function nameKey(name) {
  return name.normalize('NFKC').toLowerCase();
}

export class Ledger {
  constructor(path, timeZone, clock = () => new Date()) {
    this.timeZone = timeZone;
    this.today = localCalendar(timeZone, clock);
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');

    try {
      this.transaction(() => {
        const { user_version: version } = this.db.prepare('PRAGMA user_version').get();
        if (version === 0) this.initialize();
        if (version > 1) throw new Error('The ledger requires a newer finance-mcp version.');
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

  transaction(work) {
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

  paymentOption(id) {
    const option = this.db.prepare(`
      SELECT item.id, item.parent_id AS parentId, item.name,
        (item.archived OR coalesce(parent.archived, 0)) AS archived
      FROM payment_options item LEFT JOIN payment_options parent ON parent.id = item.parent_id
      WHERE item.id = ?
    `).get(id);
    if (!option) throw new LedgerError('payment_option_not_found', 'Payment option does not exist.');
    return { ...option, archived: Boolean(option.archived) };
  }

  listPaymentOptions(includeArchived) {
    const options = this.db.prepare(`
      SELECT item.id, item.parent_id AS parentId, item.name,
        (item.archived OR coalesce(parent.archived, 0)) AS archived
      FROM payment_options item LEFT JOIN payment_options parent ON parent.id = item.parent_id
      WHERE ? OR (item.archived = 0 AND coalesce(parent.archived, 0) = 0)
      ORDER BY coalesce(parent.name_key, item.name_key), item.parent_id IS NOT NULL, item.name_key
    `).all(Number(includeArchived));
    return { options: options.map(option => ({ ...option, archived: Boolean(option.archived) })) };
  }

  ensureAvailableName(name, parentId, excludeId = '') {
    const duplicate = this.db.prepare(`
      SELECT id FROM payment_options WHERE parent_id IS ? AND name_key = ? AND id <> ?
    `).get(parentId, nameKey(name), excludeId);
    if (duplicate) throw new LedgerError('payment_name_taken', 'That name is already used at this payment level.');
  }

  addPaymentOption(name, parentId = null) {
    return this.transaction(() => {
      if (parentId) {
        const parent = this.paymentOption(parentId);
        if (parent.parentId || parent.archived) {
          throw new LedgerError('invalid_payment_parent', 'Choose an active top-level payment method.');
        }
      }
      this.ensureAvailableName(name, parentId);
      const id = randomUUID();
      this.db.prepare('INSERT INTO payment_options (id, parent_id, name, name_key) VALUES (?, ?, ?, ?)')
        .run(id, parentId, name, nameKey(name));
      return { option: this.paymentOption(id) };
    });
  }

  renamePaymentOption(id, name) {
    return this.transaction(() => {
      const option = this.paymentOption(id);
      this.ensureAvailableName(name, option.parentId, id);
      this.db.prepare('UPDATE payment_options SET name = ?, name_key = ? WHERE id = ?').run(name, nameKey(name), id);
      return { option: this.paymentOption(id) };
    });
  }

  archivePaymentOption(id) {
    return this.transaction(() => {
      this.paymentOption(id);
      this.db.prepare('UPDATE payment_options SET archived = 1 WHERE id = ?').run(id);
      return { option: this.paymentOption(id) };
    });
  }

  validatePayment(methodId, subMethodId, allowArchived = false) {
    if (methodId) {
      const method = this.paymentOption(methodId);
      if (method.parentId || (!allowArchived && method.archived)) {
        throw new LedgerError('invalid_payment_method', 'Choose a top-level payment method available for this operation.');
      }
    }
    if (subMethodId) {
      const subMethod = this.paymentOption(subMethodId);
      if (!methodId || subMethod.parentId !== methodId || (!allowArchived && subMethod.archived)) {
        throw new LedgerError('invalid_payment_sub_method', 'Choose an available sub-method under the selected method.');
      }
    }
  }

  addExpense({ requestKey, amountPaise, category, description, date, paymentMethodId = null, paymentSubMethodId = null }) {
    const hash = createHash('sha256')
      .update(JSON.stringify([amountPaise, category, description, date ?? null, paymentMethodId, paymentSubMethodId]))
      .digest('hex');

    return this.transaction(() => {
      const previous = this.db.prepare('SELECT payload_hash, receipt FROM expense_requests WHERE request_key = ?')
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

      this.validatePayment(paymentMethodId, paymentSubMethodId);
      const id = randomUUID();
      this.db.prepare(`
        INSERT INTO expenses (id, amount_paise, category, description, expense_date, payment_method_id, payment_sub_method_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, amountPaise, category, description, date ?? this.today(), paymentMethodId, paymentSubMethodId);
      const { expense } = this.getExpense(id);
      this.db.prepare('INSERT INTO expense_requests (request_key, payload_hash, expense_id, receipt) VALUES (?, ?, ?, ?)')
        .run(requestKey, hash, id, JSON.stringify(expense));
      return { expense, replayed: false };
    });
  }

  getExpense(id) {
    const expense = this.db.prepare(`SELECT ${EXPENSE_FIELDS} FROM expenses WHERE id = ?`).get(id);
    if (!expense) throw new LedgerError('expense_not_found', 'Expense does not exist.');
    return { expense };
  }

  editExpense(id, changes) {
    return this.transaction(() => {
      const { expense: previous } = this.getExpense(id);
      const next = { ...previous, ...changes };
      if (next.paymentMethodId !== previous.paymentMethodId && changes.paymentSubMethodId === undefined) {
        next.paymentSubMethodId = null;
      }
      if (next.paymentMethodId !== previous.paymentMethodId || next.paymentSubMethodId !== previous.paymentSubMethodId) {
        this.validatePayment(next.paymentMethodId, next.paymentSubMethodId);
      }
      this.db.prepare(`
        UPDATE expenses SET amount_paise = ?, category = ?, description = ?, expense_date = ?,
          payment_method_id = ?, payment_sub_method_id = ? WHERE id = ?
      `).run(next.amountPaise, next.category, next.description, next.date, next.paymentMethodId, next.paymentSubMethodId, id);
      return this.getExpense(id);
    });
  }

  deleteExpense(id) {
    return this.transaction(() => {
      const { changes } = this.db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
      if (changes === 0) throw new LedgerError('expense_not_found', 'Expense does not exist.');
      this.db.prepare('UPDATE expense_requests SET receipt = NULL WHERE expense_id = ?').run(id);
      return { deletedId: id };
    });
  }

  expenseQuery({ range, category, paymentMethodId, paymentSubMethodId, descriptionContains }) {
    const window = dateRange(range, this.today());
    const conditions = ['expense_date BETWEEN ? AND ?'];
    const values = [window.from, window.through];

    if (paymentSubMethodId !== undefined) {
      const option = this.paymentOption(paymentSubMethodId);
      this.validatePayment(paymentMethodId ?? option.parentId, paymentSubMethodId, true);
    } else if (paymentMethodId) {
      this.validatePayment(paymentMethodId, null, true);
    }
    if (paymentMethodId === null && paymentSubMethodId !== undefined) {
      throw new LedgerError('invalid_payment_filter', 'Unspecified payments cannot have a sub-method.');
    }

    for (const [column, value] of [
      ['category', category], ['payment_method_id', paymentMethodId], ['payment_sub_method_id', paymentSubMethodId],
    ]) {
      if (value === undefined) continue;
      conditions.push(`${column} IS ?`);
      values.push(value);
    }
    if (descriptionContains !== undefined) {
      conditions.push('instr(lower(description), lower(?)) > 0');
      values.push(descriptionContains);
    }
    return { window, where: conditions.join(' AND '), values };
  }

  listExpenses({ limit, offset, ...filters }) {
    const { window, where, values } = this.expenseQuery(filters);
    const rows = this.db.prepare(`
      SELECT ${EXPENSE_FIELDS} FROM expenses WHERE ${where}
      ORDER BY expense_date DESC, id DESC LIMIT ? OFFSET ?
    `).all(...values, limit + 1, offset);
    return { ...window, expenses: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null };
  }

  summarizeExpenses(filters) {
    const { window, where, values } = this.expenseQuery(filters);
    const rows = this.db.prepare(`
      SELECT category, payment_method_id AS paymentMethodId, payment_sub_method_id AS paymentSubMethodId,
        sum(amount_paise) AS totalPaise, count(*) AS count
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
    const catalog = new Map(this.listPaymentOptions(true).options.map(option => [option.id, option.name]));
    return {
      ...window, ...total,
      byCategory: [...categories.values()],
      byPaymentMethod: [...methods.values()].map(row => ({ ...row, name: catalog.get(row.paymentMethodId) ?? 'Unspecified' })),
      byPaymentSubMethod: [...subMethods.values()].map(row => ({ ...row, name: catalog.get(row.paymentSubMethodId) })),
    };
  }

  setMonthlyBudget(amountPaise) {
    const today = this.today();
    const month = today.slice(0, 7);
    return this.transaction(() => {
      this.db.prepare(`
        INSERT INTO budgets (effective_month, amount_paise) VALUES (?, ?)
        ON CONFLICT (effective_month) DO UPDATE SET amount_paise = excluded.amount_paise
      `).run(month, amountPaise);
      return this.getMonthlyBudget(month, today);
    });
  }

  getMonthlyBudget(month, today = this.today()) {
    const currentMonth = today.slice(0, 7);
    const selectedMonth = month ?? currentMonth;
    const budget = this.db.prepare(`
      SELECT effective_month AS effectiveMonth, amount_paise AS limitPaise
      FROM budgets WHERE effective_month <= ? ORDER BY effective_month DESC LIMIT 1
    `).get(selectedMonth);
    const through = selectedMonth === currentMonth ? today : `${selectedMonth}-31`;
    const { spentPaise } = this.db.prepare(`
      SELECT coalesce(sum(amount_paise), 0) AS spentPaise FROM expenses WHERE expense_date BETWEEN ? AND ?
    `).get(`${selectedMonth}-01`, through);
    return {
      month: selectedMonth,
      effectiveMonth: budget?.effectiveMonth ?? null,
      limitPaise: budget?.limitPaise ?? null,
      spentPaise,
      remainingPaise: budget ? budget.limitPaise - spentPaise : null,
    };
  }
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
