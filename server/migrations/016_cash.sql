BEGIN;
CREATE TABLE IF NOT EXISTS cash_temp_codes (
 code UUID PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES cash_accounts,
 expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '15 minutes'
);
CREATE INDEX IF NOT EXISTS cash_temp_expiry ON cash_temp_codes(expires_at);
CREATE TABLE IF NOT EXISTS cash_crypto_orders (
 id UUID PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES cash_accounts,
 request_id UUID NOT NULL,
 reference TEXT NOT NULL UNIQUE,
 asset TEXT NOT NULL CHECK(asset IN ('SOL','USDC')),
 cents INTEGER NOT NULL CHECK(cents BETWEEN 100 AND 10000),
 usd_price NUMERIC(24,12) NOT NULL CHECK(usd_price>0),
 units BIGINT NOT NULL CHECK(units>0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '120 seconds',
 state TEXT NOT NULL DEFAULT 'estimate' CHECK(state IN ('estimate','pending','paid','review','expired')),
 UNIQUE(owner_id,request_id)
);
CREATE INDEX IF NOT EXISTS cash_crypto_history ON cash_crypto_orders(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS cash_payment_audit (
 signature TEXT NOT NULL,
 order_id UUID NOT NULL REFERENCES cash_crypto_orders,
 outcome TEXT NOT NULL,
 observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(signature,order_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS cash_credit_once ON cash_payment_audit(signature) WHERE outcome='paid';
CREATE UNIQUE INDEX IF NOT EXISTS cash_order_once ON cash_payment_audit(order_id) WHERE outcome='paid';
COMMIT;
