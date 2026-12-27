// Offline settlement candidate. No live invocation from the HTTP service.
// Do not expose submission or wallet requests until commercial review.
import {unitsFor} from './quotes.mjs';
import bs58 from 'bs58';
import {rpc,solanaPay} from './solana-pay.mjs';
export {rpc,mint,system,token} from './solana-pay.mjs';

export const treasury='FE5prDCD79bb1ud8zrGouSQJKMbcdHsxJdNRFqfJA7Cz';
// Treasury ATA derived from [treasury, token program, USDC mint]. Recheck ownership per verification.
export const ata='9whsBPefTU39t1TNbZ1jTnjFMKqsyGjVNW4tNZVjNf6y';

const provider=solanaPay({treasury,ata,label:'1AGE Cash'});
export const {walletRequest,checkNetwork,classify}=provider;

// Only an internal reconciler can use this function. Fetch finality independently,
// never trust a wallet's status. Errors abort for retry without consuming a signature.
export async function reconcile(pool,id,signature,call=rpc){
  if(bs58.decode(signature).length!==64)throw Error('Invalid signature');
  const order=(await pool.query('SELECT * FROM cash_crypto_orders WHERE id=$1',[id])).rows[0];
  if(!order||order.state==='estimate')throw Error('Not payable');
  await checkNetwork(order.asset,call);
  const tx=await call('getTransaction',[signature,{commitment:'finalized',encoding:'json',maxSupportedTransactionVersion:0}]);
  const outcome=classify(order,signature,tx);
  if(outcome==='retry')return outcome;
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,16))',[signature]);
    const locked=(await client.query('SELECT * FROM cash_crypto_orders WHERE id=$1 FOR UPDATE',[id])).rows[0];
    const prior=await client.query('SELECT outcome FROM cash_payment_audit WHERE signature=$1 AND order_id=$2',[signature,id]);
    if(prior.rowCount){await client.query('COMMIT');return prior.rows[0].outcome;}
    if(!locked || locked.asset!==order.asset || locked.reference!==order.reference ||
       locked.owner_id!==order.owner_id || locked.state==='estimate')throw Error('Order changed during verification');
    if(locked.asset==='USDC' && (!/^1(\.0+)?$/.test(String(locked.usd_price)) || unitsFor(locked.cents,'USDC','1')!==String(locked.units)))
      throw Error('USDC quote mismatch');
    let status=classify(locked,signature,tx);
    if(status==='exact'){
      const used=await client.query('SELECT 1 FROM solana_pay_routes WHERE settled_signature=$1',[signature]);
      if(used.rowCount||!['pending','expired'].includes(locked.state))status='duplicate-or-review';
      else{
        const result=await client.query(`UPDATE cash_accounts SET balance_minor=balance_minor+$2,updated_at=now()
          WHERE owner_id=$1 AND NOT frozen AND balance_minor BETWEEN 0 AND 9007199254730991`,[locked.owner_id,locked.cents]);
        status=result.rowCount?'paid':'restricted';
        if(status==='paid'){
          const route=await client.query(`UPDATE solana_pay_routes SET settled_signature=$1
            WHERE reference=$2 AND product='cash' AND order_id=$3 AND subject_id=$4 AND settled_signature IS NULL`,
            [signature,locked.reference,id,locked.owner_id]);
          if(route.rowCount!==1)throw Error('Payment route mismatch');
        }
        if(status==='paid')await client.query(`INSERT INTO cash_ledger(owner_id,delta_minor,kind,source_key,description)
          VALUES($1,$2,'purchase',$3,$4)`,[locked.owner_id,locked.cents,'solana:'+signature,locked.asset+' purchase '+id]);
      }
    }
    await client.query('INSERT INTO cash_payment_audit(signature,order_id,outcome) VALUES($1,$2,$3)',[signature,id,status]);
    await client.query("UPDATE cash_crypto_orders SET state=$2 WHERE id=$1 AND state IN ('pending','expired')",[id,status==='paid'?'paid':'review']);
    await client.query('COMMIT');
    return status;
  }catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

// Paginate from newest to oldest; retry a page on outages. A delayed
// finalization is matched by block time, including after quote expiration.
export async function scanOrder(pool,id,call=rpc){
  const {rows:[order]}=await pool.query('SELECT * FROM cash_crypto_orders WHERE id=$1',[id]);
  if(!order||order.state==='estimate')throw Error('Not payable');
  await checkNetwork(order.asset,call);
  let before;
  const outcomes=[];
  do{
    const signatures=await call('getSignaturesForAddress',[order.reference,{commitment:'finalized',limit:100,before}]);
    for(const {signature} of signatures){
      outcomes.push(await reconcile(pool,id,signature,call));
    }
    before=signatures.length===100?signatures.at(-1).signature:undefined;
  }while(before);
  await pool.query("UPDATE cash_crypto_orders SET state='expired' WHERE id=$1 AND state='pending' AND expires_at<now()",[id]);
  return outcomes;
}

// Exercise the automatic settlement path only with an injected test transport.
// No scheduler, signer or public endpoint. Never scan non-Cash orders.
export async function reconcilePendingTestOrders(pool,call) {
  if(process.env.NODE_ENV!=='test' || process.env.RAILWAY_ENVIRONMENT_NAME ||
     typeof call!=='function' || call===rpc) throw Error('Isolated test transport required');
  const {rows}=await pool.query(`SELECT o.id FROM cash_crypto_orders o
    JOIN solana_pay_routes r ON r.product='cash' AND r.order_id=o.id
      AND r.reference=o.reference AND r.subject_id=o.owner_id
    WHERE o.state='pending' AND o.asset='USDC' AND r.settled_signature IS NULL
    ORDER BY o.created_at LIMIT 25`);
  return Promise.allSettled(rows.map(({id})=>scanOrder(pool,id,call)));
}
