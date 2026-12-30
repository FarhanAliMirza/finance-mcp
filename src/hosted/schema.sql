CREATE SCHEMA IF NOT EXISTS finance;
SET LOCAL search_path = finance, pg_catalog;

CREATE TABLE IF NOT EXISTS accounts (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  label text NOT NULL,
  prefix text NOT NULL,
  digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '2160 hours',
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_by_account ON api_keys (account_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS payment_options (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id') REFERENCES accounts(id),
  id text NOT NULL,
  parent_id text,
  name text NOT NULL,
  name_key text NOT NULL,
  archived integer NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, id, parent_id),
  FOREIGN KEY (account_id, parent_id) REFERENCES payment_options(account_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_option_name ON payment_options (account_id, coalesce(parent_id, ''), name_key);

CREATE TABLE IF NOT EXISTS expenses (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id') REFERENCES accounts(id),
  id text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  category text NOT NULL,
  description text NOT NULL,
  expense_date text NOT NULL,
  payment_method_id text,
  payment_sub_method_id text,
  PRIMARY KEY (account_id, id),
  CHECK (payment_sub_method_id IS NULL OR payment_method_id IS NOT NULL),
  FOREIGN KEY (account_id, payment_method_id) REFERENCES payment_options(account_id, id),
  FOREIGN KEY (account_id, payment_sub_method_id, payment_method_id) REFERENCES payment_options(account_id, id, parent_id)
);
CREATE INDEX IF NOT EXISTS expenses_by_date ON expenses (account_id, expense_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS expense_requests (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id') REFERENCES accounts(id),
  request_key text NOT NULL,
  payload_hash text NOT NULL,
  expense_id text NOT NULL,
  receipt text,
  PRIMARY KEY (account_id, request_key),
  UNIQUE (account_id, expense_id)
);

CREATE TABLE IF NOT EXISTS budgets (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id') REFERENCES accounts(id),
  effective_month text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  PRIMARY KEY (account_id, effective_month)
);

CREATE TABLE IF NOT EXISTS tags (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id') REFERENCES accounts(id),
  id text NOT NULL,
  name text NOT NULL,
  name_key text NOT NULL,
  color text NOT NULL,
  archived integer NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, name_key)
);

CREATE TABLE IF NOT EXISTS tag_rules (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id'),
  id text NOT NULL,
  tag_id text NOT NULL,
  starts text NOT NULL,
  ends text NOT NULL CHECK (ends >= starts),
  categories text NOT NULL,
  PRIMARY KEY (account_id, id),
  FOREIGN KEY (account_id, tag_id) REFERENCES tags(account_id, id)
);

CREATE TABLE IF NOT EXISTS expense_tags (
  account_id text NOT NULL DEFAULT current_setting('finance.account_id'),
  expense_id text NOT NULL,
  tag_id text NOT NULL,
  PRIMARY KEY (account_id, expense_id, tag_id),
  FOREIGN KEY (account_id, expense_id) REFERENCES expenses(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, tag_id) REFERENCES tags(account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS expenses_by_tag ON expense_tags (account_id, tag_id, expense_id);

DO $$
DECLARE ledger_table text;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'finance_ledger_runtime') THEN
    CREATE ROLE finance_ledger_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT finance_ledger_runtime TO %I', session_user);
  FOREACH ledger_table IN ARRAY ARRAY['payment_options', 'expenses', 'expense_requests', 'budgets', 'tags', 'expense_tags', 'tag_rules'] LOOP
    -- Avoid taking exclusive table locks on every startup while requests are reading the ledger.
    IF NOT EXISTS (
      SELECT FROM pg_class WHERE oid = format('finance.%I', ledger_table)::regclass
        AND relrowsecurity AND relforcerowsecurity
    ) THEN
      EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY', ledger_table);
      EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY', ledger_table);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'finance' AND tablename = ledger_table AND policyname = 'own_ledger') THEN
      EXECUTE format('CREATE POLICY own_ledger ON finance.%I TO finance_ledger_runtime USING (account_id = current_setting(''finance.account_id'', true)) WITH CHECK (account_id = current_setting(''finance.account_id'', true))', ledger_table);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON finance.%I TO finance_ledger_runtime', ledger_table);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA finance TO finance_ledger_runtime;

CREATE TABLE IF NOT EXISTS finance.dashboard_users (
  issuer text NOT NULL,
  user_id text NOT NULL,
  account_id text UNIQUE NOT NULL REFERENCES finance.accounts(id),
  PRIMARY KEY (issuer, user_id)
);

ALTER TABLE finance.dashboard_users ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
