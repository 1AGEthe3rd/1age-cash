// A single, explicitly approved 1AC trial. No public checkout switch.
import {randomUUID} from 'node:crypto';
import {newReference} from './solana-pay.mjs';
import {spot,unitsFor,amount} from './quotes.mjs';
import {walletRequest,scanOrder,treasury,mint} from './solana.mjs';

export function approved(env,owner){
  return env.NODE_ENV==='production' && env.RAILWAY_ENVIRONMENT_NAME==='production' &&
    env.CASH_PAYMENT_NETWORK==='mainnet-beta' &&
    env.CASH_PILOT_AUTHORIZATION==='APPROVE_ONE_1AC_USDC_TEST' &&
    env.CASH_SECURITY_REVIEW==='verified' && env.CASH_MERCHANT_REVIEW==='verified' &&
    env.CASH_SETTLEMENT_REVIEW==='verified' && env.CASH_LEDGER_ISOLATED==='verified' &&
    !!env.CASH_FOUNDER_SUBJECT && owner===env.AUTH_ISSUER+'#'+env.CASH_FOUNDER_SUBJECT &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(env.CASH_PILOT_ID) &&
    !env.STRIPE_SECRET_KEY && !Object.keys(env).some(k=>k.startsWith('CASH_ENABLE_')&&env[k]==='true');
}

export async function receipt(db,owner,id){
  const {rows:[row]}=await db.query(`SELECT o.id,o.cents,o.asset,o.units,o.state,o.expires_at,
     a.signature,l.id AS ledger_id,l.created_at AS credited_at
    FROM cash_crypto_orders o
    JOIN solana_pay_routes r ON r.reference=o.reference AND r.subject_id=o.owner_id
      AND r.product='cash' AND r.order_id=o.id
    LEFT JOIN cash_payment_audit a ON a.order_id=o.id AND a.outcome='paid' AND a.signature=r.settled_signature
    LEFT JOIN cash_ledger l ON l.owner_id=o.owner_id AND l.source_key='solana:'||a.signature
      AND l.kind='purchase' AND l.delta_minor=o.cents
    WHERE o.owner_id=$1 AND o.id=$2 AND o.state<>'estimate'`,[owner,id]);
  if(!row)return null;
  if(row.state==='paid'&&!row.ledger_id)throw Error('Reconciliation required');
  return {...row,network:'mainnet-beta',amount:amount(row),cash:(BigInt(row.cents)/100n)+'.'+String(row.cents%100).padStart(2,'0')};
}

export async function reserve(db,owner,request,price){
  const units=unitsFor(100,'USDC',price);
  if(BigInt(units)<980000n||BigInt(units)>1020000n)throw Error('Price outside pilot bounds');
  const args=[owner,request];
  await db.query(`INSERT INTO cash_crypto_orders(owner_id,request_id,id,reference,cents,asset,usd_price,units,state)
    SELECT $1,$2,$3,$4,100,'USDC',$5,$6,'pending' FROM cash_accounts
    WHERE owner_id=$1 AND NOT frozen AND balance_minor=0
    AND NOT EXISTS(SELECT 1 FROM cash_ledger WHERE owner_id=$1)
    ON CONFLICT(owner_id,request_id) DO NOTHING`,[...args,randomUUID(),newReference(),price,units]);
  const {rows:[order]}=await db.query("SELECT * FROM cash_crypto_orders WHERE owner_id=$1 AND request_id=$2 AND asset='USDC' AND cents=100 AND state='pending' AND expires_at>now()",args);
  if(!order)throw Error('No payable trial');
  return order;
}

export function attachPilot(app,pool,{identity,json},env=process.env){
  app.get('/api/cash/receipts/:id',identity,async(req,res)=>{
    try{
      if(!/^[a-f0-9-]{36}$/.test(req.params.id))return res.sendStatus(404);
      const data=await receipt(pool,req.ownerId,req.params.id);
      return data?res.json(data):res.sendStatus(404);
    }catch{return res.sendStatus(503);}
  });
  app.post('/api/cash/founder-payment',identity,json,async(req,res)=>{
    if(!approved(env,req.ownerId))return res.sendStatus(403);
    const args=[req.ownerId,env.CASH_PILOT_ID];
    try{
      if(req.body?.action==='check'){
        const {rows:[o]}=await pool.query("SELECT id,state FROM cash_crypto_orders WHERE owner_id=$1 AND request_id=$2 AND state<>'estimate'",args);
        if(!o)return res.sendStatus(404);
        if(o.state!=='paid')await scanOrder(pool,o.id);
        return res.json(await receipt(pool,req.ownerId,o.id));
      }
      if(req.body?.action!=='quote'||req.body.confirm!=='1.00 1AC')return res.sendStatus(400);
      const o=await reserve(pool,...args,await spot('USDC'));
      const request=await walletRequest(o);
      return res.json({...request,id:o.id,network:'mainnet-beta',treasury,mint,asset:o.asset,
        amount:amount(o),cash:'1.00',expires:o.expires_at,fees:'Wallet network fee extra. Review before signing.'});
    }catch{return res.status(503).json({error:'Trial unavailable. Check order before retrying.'});}
  });
}
