BEGIN;
CREATE TABLE IF NOT EXISTS cash_transfers (
 sender_id TEXT NOT NULL REFERENCES cash_accounts(owner_id),
 request_id UUID NOT NULL,
 recipient_id TEXT NOT NULL REFERENCES cash_accounts(owner_id),
 amount_minor BIGINT NOT NULL CHECK(amount_minor BETWEEN 1 AND 25000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(sender_id,request_id),
 CHECK(sender_id<>recipient_id)
);
CREATE OR REPLACE FUNCTION cash_transfer_sandbox(p_sender TEXT,p_recipient TEXT,p_request UUID,p_amount BIGINT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE prior cash_transfers%ROWTYPE;
DECLARE sender cash_accounts%ROWTYPE;
DECLARE recipient cash_accounts%ROWTYPE;
DECLARE reserved BIGINT;
BEGIN
 IF p_sender IS NULL OR p_recipient IS NULL OR p_sender=p_recipient OR p_request IS NULL OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 25000 THEN RAISE EXCEPTION 'Invalid transfer'; END IF;
 -- Lock both existing accounts in consistent order.
 PERFORM owner_id FROM cash_accounts WHERE owner_id IN(p_sender,p_recipient) ORDER BY owner_id FOR UPDATE;
 SELECT * INTO prior FROM cash_transfers WHERE sender_id=p_sender AND request_id=p_request;
 IF FOUND THEN
   IF prior.recipient_id<>p_recipient OR prior.amount_minor<>p_amount THEN RAISE EXCEPTION 'Request conflict'; END IF;
   RETURN FALSE;
 END IF;
 SELECT * INTO sender FROM cash_accounts WHERE owner_id=p_sender;
 SELECT * INTO recipient FROM cash_accounts WHERE owner_id=p_recipient;
 IF sender.owner_id IS NULL OR recipient.owner_id IS NULL OR sender.frozen OR recipient.frozen OR sender.balance_minor<p_amount OR recipient.balance_minor<0 THEN RAISE EXCEPTION 'Transfer unavailable'; END IF;
 SELECT COALESCE(SUM(amount_cents),0) INTO reserved FROM cash_orders WHERE owner_id=p_recipient AND state='pending' AND created_at>now()-interval '1 day';
 IF recipient.balance_minor+reserved+p_amount>25000 THEN RAISE EXCEPTION 'Recipient limit exceeded'; END IF;
 INSERT INTO cash_transfers(sender_id,request_id,recipient_id,amount_minor) VALUES(p_sender,p_request,p_recipient,p_amount);
 UPDATE cash_accounts SET balance_minor=balance_minor-p_amount,updated_at=now() WHERE owner_id=p_sender;
 UPDATE cash_accounts SET balance_minor=balance_minor+p_amount,updated_at=now() WHERE owner_id=p_recipient;
 INSERT INTO cash_ledger(owner_id,delta_minor,kind,source_key,description) VALUES
 (p_sender,-p_amount,'transfer_test_debit','transfer:'||p_sender||':'||p_request::text||':debit','Sandbox Cash sent'),
 (p_recipient,p_amount,'transfer_test_credit','transfer:'||p_sender||':'||p_request::text||':credit','Sandbox Cash received');
 RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION cash_transfer_sandbox(TEXT,TEXT,UUID,BIGINT) FROM PUBLIC;
COMMIT;
-- Explicit execution grant to a reviewed sandbox API role required.
