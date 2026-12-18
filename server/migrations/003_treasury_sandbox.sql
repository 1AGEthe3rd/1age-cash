-- Sandbox treasury issuance: apply after server/schema.sql.
BEGIN;
CREATE TABLE IF NOT EXISTS cash_treasury_issuance (
 request_id UUID PRIMARY KEY,
 actor_id TEXT NOT NULL,
 owner_id TEXT NOT NULL REFERENCES cash_accounts(owner_id),
 amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 25000),
 reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 240),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION cash_issue_sandbox(
 p_request UUID, p_actor TEXT, p_owner TEXT, p_amount BIGINT, p_reason TEXT
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE existing cash_treasury_issuance%ROWTYPE;
BEGIN
 IF p_request IS NULL OR p_actor IS NULL OR length(p_actor)=0 OR p_owner IS NULL OR length(p_owner)=0 OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 25000 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 240 THEN
   RAISE EXCEPTION 'Invalid issuance';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO existing FROM cash_treasury_issuance WHERE request_id=p_request;
 IF FOUND THEN
   IF existing.actor_id IS DISTINCT FROM p_actor OR existing.owner_id IS DISTINCT FROM p_owner OR existing.amount_minor IS DISTINCT FROM p_amount OR existing.reason IS DISTINCT FROM trim(p_reason) THEN
     RAISE EXCEPTION 'Issuance request conflict';
   END IF;
   RETURN FALSE;
 END IF;
 INSERT INTO cash_accounts(owner_id) VALUES(p_owner) ON CONFLICT DO NOTHING;
 UPDATE cash_accounts SET balance_minor=balance_minor+p_amount, updated_at=now()
 WHERE owner_id=p_owner AND NOT frozen AND balance_minor>=0 AND balance_minor<=25000-p_amount;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account restricted or sandbox limit exceeded'; END IF;
 INSERT INTO cash_treasury_issuance(request_id,actor_id,owner_id,amount_minor,reason)
 VALUES(p_request,p_actor,p_owner,p_amount,trim(p_reason));
 INSERT INTO cash_ledger(owner_id,delta_minor,kind,source_key,description)
 VALUES(p_owner,p_amount,'treasury_test_credit','treasury:'||p_request::text,trim(p_reason));
 RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION cash_issue_sandbox(UUID,TEXT,TEXT,BIGINT,TEXT) FROM PUBLIC;
COMMIT;
-- No HTTP route or role grant is installed by this migration.
-- Grant execution only to a dedicated sandbox treasury role after authorization review.
