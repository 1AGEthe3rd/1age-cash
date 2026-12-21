import {randomUUID,randomBytes} from 'node:crypto';
import bs58 from 'bs58';
import {validReceiveCode} from './transfers.mjs';

export const decimals={SOL:9,USDC:6};
export function validate(cents,asset){
  if(!['SOL','USDC'].includes(asset)||!Number.isSafeInteger(cents)||cents<100||cents>10000)
    throw new TypeError('Invalid purchase');
}
export function unitsFor(cents,asset,price){
  validate(cents,asset);
  if(typeof price!=='string'||!/^\d{1,8}(\.\d{1,12})?$/.test(price))throw Error('Invalid price');
  const [whole,frac='']=price.split('.');
  const divisor=100n*BigInt(whole+frac);
  const numerator=BigInt(cents)*10n**BigInt(decimals[asset]+frac.length);
  if(!divisor)throw Error('Missing price');
  const units=(numerator+divisor-1n)/divisor;
  if(units>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Out of range');
  return units.toString();
}
export function amount(order){
  const n=decimals[order.asset], raw=String(order.units).padStart(n+1,'0');
  return raw.slice(0,-n)+'.'+raw.slice(-n);
}
async function spot(asset){
  const r=await fetch('https://api.coinbase.com/v2/prices/'+asset+'-USD/spot',{
    redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store'
  });
  if(!r.ok||!(Math.abs(Date.now()-Date.parse(r.headers.get('date')))<60000))throw Error('Stale price');
  const {data}=await r.json();
  if(data.base!==asset||data.currency!=='USD')throw Error('Wrong pair');
  return data.amount;
}
// Only non-payable estimates can be issued in this release. Never serialize
// a treasury address, reference, payment request or QR into this endpoint.
export function attachEstimates(app,pool,{identity,json,account}){
  const send=(res,o)=>res.json(o?{id:o.id,cents:o.cents,asset:o.asset,amount:amount(o),
    expires_at:o.expires_at,state:o.state,payable:false}:{payable:false});
  app.get('/api/cash/estimate',identity,async(req,res)=>{
    try{
      const result=await pool.query("SELECT * FROM cash_crypto_orders WHERE owner_id=$1 AND state='estimate' ORDER BY created_at DESC LIMIT 1",[req.ownerId]);
      send(res,result.rows[0]);
    }catch{res.status(503).json({error:'Estimate unavailable'});}
  });
  app.post('/api/cash/estimate',identity,json,async(req,res)=>{
    const {cents,asset,request_id}=req.body||{};
    try{validate(cents,asset);if(!validReceiveCode(request_id))throw Error();}
    catch{return res.status(400).json({error:'Invalid estimate request'});}
    try{
      const current=await account(req.ownerId);
      if(current.frozen||BigInt(current.balance_minor)<0n)return res.sendStatus(403);
      const keys=[req.ownerId,request_id];
      let order=(await pool.query('SELECT * FROM cash_crypto_orders WHERE owner_id=$1 AND request_id=$2',keys)).rows[0];
      if(!order){
        const price=await spot(asset);
        const reference=bs58.encode(randomBytes(32));
        const result=await pool.query(`INSERT INTO cash_crypto_orders
          (owner_id,request_id,id,reference,cents,asset,usd_price,units)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(owner_id,request_id)
          DO UPDATE SET request_id=excluded.request_id RETURNING *`,
          [...keys,randomUUID(),reference,cents,asset,price,unitsFor(cents,asset,price)]);
        order=result.rows[0];
      }
      if(order.cents!==cents||order.asset!==asset||order.state!=='estimate')return res.sendStatus(409);
      send(res,order);
    }catch{res.status(503).json({error:'Estimate unavailable'});}
  });
}
