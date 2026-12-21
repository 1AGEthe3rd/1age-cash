-- Shared routing and replay keys only. Each product owns its financial records.
BEGIN;
CREATE TABLE IF NOT EXISTS solana_pay_routes (
 reference TEXT PRIMARY KEY,
 product TEXT NOT NULL CHECK(length(product) BETWEEN 1 AND 64),
 order_id UUID NOT NULL,
 subject_id TEXT NOT NULL CHECK(length(subject_id)>0),
 settled_signature TEXT UNIQUE,
 UNIQUE(product,order_id)
);
REVOKE ALL ON solana_pay_routes FROM PUBLIC;

-- Register existing Cash references without replacing routes or moving balances.
INSERT INTO solana_pay_routes(reference,product,order_id,subject_id,settled_signature)
SELECT o.reference,'cash',o.id,o.owner_id,a.signature
FROM cash_crypto_orders o LEFT JOIN cash_payment_audit a ON a.order_id=o.id AND a.outcome='paid'
ON CONFLICT(reference) DO NOTHING;
DO $$
BEGIN
 IF EXISTS (
   SELECT FROM cash_crypto_orders o JOIN solana_pay_routes r USING(reference)
   WHERE (r.product,r.order_id,r.subject_id) IS DISTINCT FROM ('cash'::text,o.id,o.owner_id)
 ) THEN RAISE EXCEPTION 'Payment reference collision'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION cash_route_order() RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
 INSERT INTO solana_pay_routes(reference,product,order_id,subject_id)
 VALUES(NEW.reference,'cash',NEW.id,NEW.owner_id);
 RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER cash_register_reference AFTER INSERT ON cash_crypto_orders
FOR EACH ROW EXECUTE FUNCTION cash_route_order();
COMMIT;
