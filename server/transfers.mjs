// Sandbox transfer API. The sender is always the verified token subject.
// Receive codes are opaque routing identifiers, never authentication secrets.
import { randomUUID } from 'node:crypto';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validReceiveCode(value) { return typeof value==='string' && UUID.test(value); }
export function parseTransfer(body) {
  const {receive_code,request_id,amount_minor}=body||{};
  if(!validReceiveCode(receive_code)||!validReceiveCode(request_id)||
     !Number.isSafeInteger(amount_minor)||amount_minor<1||amount_minor>25000)
    throw new TypeError('Invalid sandbox transfer');
  return {receiveCode:receive_code.toLowerCase(),requestId:request_id.toLowerCase(),amountMinor:amount_minor};
}
export function attachTransfers(app,pool,env,{identity,json,account,browserClient}) {
  if(env.CASH_ENABLE_TRANSFERS!=='true') return;
  if(env.NODE_ENV!=='staging'||browserClient!=='1age-cash'||env.CASH_ENABLE_TEST_CHECKOUT==='true')
    throw Error('Transfers require isolated staging Cash with checkout disabled');
  if(env.CASH_ENABLE_PREVIEW_CLAIMS==='true') {
    app.post('/api/cash/preview-claim',identity,async(req,res)=>{
      try {
        await account(req.ownerId);
        const result=await pool.query('SELECT cash_claim_preview($1,$2) AS claimed',[req.ownerId,randomUUID()]);
        res.status(result.rows[0].claimed?201:200).json({claimed:result.rows[0].claimed,amount_minor:1000,sandbox:true});
      } catch(error) {
        if(error.code==='P0001')return res.status(409).json({error:'Preview claim unavailable or allocation exhausted.'});
        res.status(503).json({error:'Preview claim temporarily unavailable.'});
      }
    });
  }
  app.post('/api/cash/receive-code',identity,json,async(req,res)=>{
    try {
      await account(req.ownerId);
      if(req.body?.temporary===true){
        const {rows}=await pool.query('INSERT INTO cash_temp_codes(owner_id,code) VALUES($1,$2) RETURNING code AS receive_code,expires_at',[req.ownerId,randomUUID()]);
        return res.status(201).json({...rows[0],sandbox:true});
      }
      const result=await pool.query(
        'INSERT INTO cash_receive_codes(owner_id,receive_code) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET owner_id=EXCLUDED.owner_id RETURNING receive_code',
        [req.ownerId,randomUUID()]);
      res.json({receive_code:result.rows[0].receive_code,sandbox:true});
    } catch { res.status(503).json({error:'Receive code unavailable.'}); }
  });
  app.post('/api/cash/transfer',identity,json,async(req,res)=>{
    let transfer;
    try { transfer=parseTransfer(req.body); }
    catch { return res.status(400).json({error:'Invalid sandbox transfer request.'}); }
    try {
      const result=await pool.query(
        `SELECT cash_transfer_sandbox($1,owner_id,$2,$3) AS transferred FROM (
          SELECT owner_id FROM cash_receive_codes WHERE receive_code=$4
          UNION SELECT owner_id FROM cash_temp_codes c WHERE code=$4 AND
            (expires_at>now() OR EXISTS (SELECT 1 FROM cash_transfers t WHERE t.sender_id=$1 AND t.request_id=$2 AND t.recipient_id=c.owner_id))
        ) recipients WHERE owner_id<>$1`,
        [req.ownerId,transfer.requestId,transfer.amountMinor,transfer.receiveCode]);
      if(!result.rowCount) return res.status(409).json({error:'Transfer unavailable. Check the recipient code.'});
      res.status(result.rows[0].transferred?201:200).json({
        request_id:transfer.requestId,transferred:result.rows[0].transferred,
        amount_minor:transfer.amountMinor,sandbox:true});
    } catch(error) {
      if(error.code==='P0001') return res.status(409).json({error:'Transfer rejected. Check balance, recipient and request.'});
      res.status(503).json({error:'Transfer unavailable. Retry the same request ID.'});
    }
  });
}
