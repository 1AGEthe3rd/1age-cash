// Offline settlement candidate. No live invocation from the HTTP service.
// Do not expose submission or wallet requests until commercial review.
import bs58 from 'bs58';
import QRCode from 'qrcode';
import {amount} from './quotes.mjs';

export const treasury='FE5prDCD79bb1ud8zrGouSQJKMbcdHsxJdNRFqfJA7Cz';
export const mint='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const system='11111111111111111111111111111111';
const compute='ComputeBudget111111111111111111111111111111';
const genesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
// Treasury ATA derived from [treasury, token program, native mint]. Recheck ownership per verification.
export const ata='9whsBPefTU39t1TNbZ1jTnjFMKqsyGjVNW4tNZVjNf6y';

export async function walletRequest(o,call=rpc){
  if(o.state!=='pending'||!(o.expires_at instanceof Date)||!(o.expires_at>new Date()))throw Error('No payable order');
  await checkNetwork(o.asset,call);
  if(o.expires_at<=new Date())throw Error('Expired');
  const params=new URLSearchParams({amount:amount(o),reference:o.reference,label:'1AGE Cash'});
  if(o.asset==='USDC')params.set('spl-token',mint);
  const uri='solana:'+treasury+'?'+params;
  return {uri,qr:await QRCode.toDataURL(uri,{width:360})};
}

export async function rpc(method,params=[]){
  const res=await fetch('https://api.mainnet-beta.solana.com',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:1,jsonrpc:'2.0',method,params})
  });
  if(!res.ok)throw Error('RPC unavailable');
  // Preserve large SOL treasury balances even above JS safe integer range.
  const data=JSON.parse(await res.text(),(k,v,ctx)=>{
    if(typeof v==='number'&&!Number.isSafeInteger(v)){
      if(!ctx?.source)throw Error('Inexact RPC amount');
      return ctx.source;
    }
    return v;
  });
  if(data.error||data.id!==1||!('result' in data))throw Error('Incomplete RPC response');
  return data.result;
}
export async function checkNetwork(asset,call=rpc){
  if(await call('getGenesisHash')!==genesis)throw Error('Wrong network');
  if(asset==='SOL')return;
  const {value:[m,a]}=await call('getMultipleAccounts',[[mint,ata],{commitment:'finalized',encoding:'jsonParsed'}]);
  const info=a?.data?.parsed?.info;
  if(asset!=='USDC'||m?.owner!==token||m.data.parsed.info.decimals!==6||!m.data.parsed.info.isInitialized||
    a?.owner!==token||info?.state!=='initialized'||info.mint!==mint||info.owner!==treasury)
    throw Error('USDC unavailable. Treasury must verify its associated account.');
}

export function classify(o,sig,tx){
  if(!tx?.meta||!Number.isSafeInteger(tx.blockTime))return 'retry';
  const {transaction:{message:m,signatures},meta,blockTime}=tx;
  if(signatures[0]!==sig||meta.err!==null)return 'failed';
  if(blockTime*1000<o.created_at.getTime()-1000||blockTime*1000>o.expires_at.getTime())return 'outside-window';
  if(m.addressTableLookups?.length||meta.innerInstructions?.some(group=>group.instructions.length))return 'complex';
  const keys=m.accountKeys, header=m.header;
  const instructions=m.instructions.filter(i=>keys[i.programIdIndex]!==compute);
  if(instructions.length!==1)return 'complex';
  const ix=instructions[0], indices=ix.accounts;
  const ref=keys.indexOf(o.reference);
  if(ref<keys.length-header.numReadonlyUnsignedAccounts||ref<0||indices.at(-1)!==ref)return 'reference';
  const bytes=Buffer.from(bs58.decode(ix.data));
  let received,expected;
  if(o.asset==='SOL'){
    const [from,to]=indices;
    if(keys[ix.programIdIndex]!==system||indices.length!==3||from>=header.numRequiredSignatures||
      keys[to]!==treasury||keys[from]===treasury||bytes.length!==12||bytes.readUInt32LE()!==2)return 'destination-or-asset';
    expected=bytes.readBigUInt64LE(4);
    received=BigInt(meta.postBalances[to])-BigInt(meta.preBalances[to]);
  }else{
    const [from,coin,to,owner]=indices;
    if(o.asset!=='USDC'||keys[ix.programIdIndex]!==token||indices.length!==5||keys[coin]!==mint||
      keys[to]!==ata||from===to||owner>=header.numRequiredSignatures||bytes.length!==10||bytes[0]!==12||bytes[9]!==6)return 'destination-or-asset';
    const balance=rows=>rows.find(b=>b.accountIndex===to&&b.owner===treasury&&b.mint===mint&&b.programId===token&&b.uiTokenAmount.decimals===6);
    const pre=balance(meta.preTokenBalances),post=balance(meta.postTokenBalances);
    if(!pre||!post)return 'token-account';
    expected=bytes.readBigUInt64LE(1);
    received=BigInt(post.uiTokenAmount.amount)-BigInt(pre.uiTokenAmount.amount);
  }
  if(received!==expected)return 'inconsistent';
  return received===BigInt(o.units)?'exact':received<BigInt(o.units)?'underpaid':'overpaid';
}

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
    let status=classify(locked,signature,tx);
    if(status==='exact'){
      const used=await client.query("SELECT 1 FROM cash_payment_audit WHERE signature=$1 AND outcome='paid'",[signature]);
      if(used.rowCount||!['pending','expired'].includes(locked.state))status='duplicate-or-review';
      else{
        const result=await client.query(`UPDATE cash_accounts SET balance_minor=balance_minor+$2,updated_at=now()
          WHERE owner_id=$1 AND NOT frozen AND balance_minor BETWEEN 0 AND 9007199254730991`,[locked.owner_id,locked.cents]);
        status=result.rowCount?'paid':'restricted';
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
