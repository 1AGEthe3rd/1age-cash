-- Build 014: limited, non-purchasable staging credits. No monetary value.
BEGIN;
CREATE TABLE IF NOT EXISTS cash_preview_claims (
 owner_id TEXT PRIMARY KEY REFERENCES cash_accounts(owner_id),
 request_id UUID NOT NULL UNIQUE REFERENCES cash_treasury_issuance(request_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION cash_claim_preview(p_owner TEXT,p_request UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
 IF p_owner IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'Invalid claim'; END IF;
 PERFORM pg_advisory_xact_lock(140014);
 IF EXISTS(SELECT 1 FROM cash_preview_claims WHERE owner_id=p_owner) THEN RETURN FALSE; END IF;
 IF (SELECT COUNT(*) FROM cash_preview_claims)>=100 THEN RAISE EXCEPTION 'Preview allocation exhausted'; END IF;
 IF NOT cash_issue_sandbox(p_request,'sandbox:preview-014',p_owner,1000,'One-time preview test credits') THEN
   RAISE EXCEPTION 'Unexpected issuance replay';
 END IF;
 INSERT INTO cash_preview_claims(owner_id,request_id) VALUES(p_owner,p_request);
 RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION cash_claim_preview(TEXT,UUID) FROM PUBLIC;
COMMIT;
