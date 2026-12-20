// Sandbox only. Separate admin audience and client, explicit subject allowlist.
import { createIdentityVerifier } from './identity.mjs';
import { validReceiveCode } from './transfers.mjs';
export function attachTreasury(app, pool, env, authConfig, json) {
  if (env.CASH_ENABLE_TREASURY !== 'true') return;
  if (env.NODE_ENV !== 'staging' || env.CASH_ENABLE_TRANSFERS !== 'true' || env.CASH_ENABLE_TEST_CHECKOUT === 'true' || !env.CASH_TREASURY_AUDIENCE || !env.CASH_TREASURY_CLIENT_ID ||
      env.CASH_TREASURY_AUDIENCE === authConfig.audience || env.CASH_TREASURY_CLIENT_ID === authConfig.browserClient)
    throw Error('Treasury requires isolated staging identity configuration');
  const admins = new Set((env.CASH_TREASURY_ADMIN_SUBJECTS || '').split(',').map(x=>x.trim()).filter(Boolean));
  if (!admins.size) throw Error('Treasury requires explicit administrator subjects');
  const verify = createIdentityVerifier({...authConfig,audience:env.CASH_TREASURY_AUDIENCE,browserClient:env.CASH_TREASURY_CLIENT_ID});
  async function admin(req,res,next) {
    try {
      const header=req.get('authorization') || '';
      if (!header.startsWith('Bearer ')) throw Error('Missing token');
      const owner=await verify(header.slice(7));
      if (!admins.has(owner.slice(authConfig.issuer.length+1))) return res.status(403).json({error:'Treasury access denied'});
      req.treasuryActor=owner;
      next();
    } catch { res.status(401).json({error:'Treasury authentication required'}); }
  }
  app.post('/api/cash/treasury/issue',admin,json,async(req,res)=>{
    const {request_id,recipient_code,amount_minor,reason}=req.body || {};
    if(typeof request_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request_id)||
      !validReceiveCode(recipient_code)||
      !Number.isSafeInteger(amount_minor)||amount_minor<1||amount_minor>25000||
      typeof reason!=='string'||!reason.trim()||reason.trim().length>240)
      return res.status(400).json({error:'Invalid issuance request'});
    try {
      const result=await pool.query('SELECT cash_issue_sandbox($1,$2,owner_id,$3,$4) AS issued FROM cash_receive_codes WHERE receive_code=$5',[request_id,req.treasuryActor,amount_minor,reason,recipient_code]);
      if(!result.rowCount) return res.status(409).json({error:'Recipient has not activated Cash or code is invalid'});
      res.status(result.rows[0].issued?201:200).json({request_id,issued:result.rows[0].issued,sandbox:true});
    } catch { res.status(409).json({error:'Issuance rejected or unavailable; verify request before retrying'}); }
  });
  app.get('/api/cash/treasury/summary',admin,async(req,res)=>{
    try {
      const result=await pool.query("SELECT (SELECT COALESCE(SUM(amount_minor),0)::text FROM cash_treasury_issuance) AS treasury_issued_minor, (SELECT COALESCE(SUM(GREATEST(balance_minor,0)),0)::text FROM cash_accounts) AS positive_balances_minor, (SELECT COUNT(*)::text FROM cash_accounts) AS account_count");
      res.json({...result.rows[0],sandbox:true});
    } catch { res.status(503).json({error:'Treasury summary unavailable'}); }
  });
}
