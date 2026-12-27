import {reconcilePendingTestOrders} from '../solana.mjs';
import {reviewCash} from '../readiness.mjs';
import {approved,reserve,receipt} from '../founder-payment.mjs';
import {routeFor,newReference} from '../solana-pay.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import bs58 from 'bs58';
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {unitsFor,amount} from '../quotes.mjs';
import {ata,mint,treasury,token,system,classify,reconcile,scanOrder,checkNetwork,walletRequest} from '../solana.mjs';

const genesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const sig=bs58.encode(randomBytes(64)), reference=bs58.encode(randomBytes(32));
const now=Math.floor(Date.now()/1000);
const order={asset:'SOL',units:'10000000',state:'pending',created_at:new Date(now*1000),expires_at:new Date(now*1000+120000),reference};
function transaction(usdc=false,n=10000000n){
  const keys=usdc?['payer','sender',ata,mint,token,reference]:['payer',treasury,system,reference];
  const data=Buffer.alloc(usdc?10:12);
  data[0]=usdc?12:2;
  data.writeBigUInt64LE(n,usdc?1:4);
  if(usdc)data[9]=6;
  const tokens=value=>[{accountIndex:2,mint,programId:token,owner:treasury,uiTokenAmount:{amount:String(value),decimals:6}}];
  return {blockTime:now,transaction:{signatures:[sig],message:{header:{numRequiredSignatures:1,numReadonlyUnsignedAccounts:usdc?3:2},
    accountKeys:keys,instructions:[{programIdIndex:usdc?4:2,accounts:usdc?[1,3,2,0,5]:[0,1,3],data:bs58.encode(data)}]}},
    meta:{err:null,preBalances:[0,0],postBalances:[0,Number(n)],preTokenBalances:tokens(0),postTokenBalances:tokens(n)}};
}
test('USD cents equal 1AC minor units, quotes round up exactly',()=>{
  for(const cents of [100,500,1000,2500,10000]){
    assert.equal(unitsFor(cents,'USDC','1.0000'),String(cents*10000));
    assert.equal(unitsFor(cents,'SOL','100'),String(cents*100000));
  }
  assert.equal(unitsFor(100,'SOL','3'),'333333334');
  assert.equal(amount(order),'0.010000000');
  for(const x of [0,-1,101.5,10001,'100'])assert.throws(()=>unitsFor(x,'SOL','1'));
  assert.throws(()=>unitsFor(100,'USDC','0'));
  assert.throws(()=>unitsFor(100,'BTC','1'));
});
test('finalized transfer validation and exceptions',async()=>{
  assert.equal(ata,'9whsBPefTU39t1TNbZ1jTnjFMKqsyGjVNW4tNZVjNf6y');
  await assert.rejects(checkNetwork('SOL',async()=>'devnet'));
  assert.equal(classify(order,sig,null),'retry');
  for(const usdc of [false,true]){
    const o={...order,asset:usdc?'USDC':'SOL'};
    const classifyTx=tx=>classify(o,sig,tx);
    assert.equal(classifyTx(transaction(usdc)),'exact');
    assert.equal(classifyTx(transaction(usdc,9n)),'underpaid');
    assert.equal(classifyTx(transaction(usdc,10000001n)),'overpaid');
    assert.equal(classifyTx(transaction(!usdc)),'destination-or-asset');
    assert.equal(classifyTx({...transaction(usdc),blockTime:now+121}),'outside-window');
    const bad=transaction(usdc);
    bad.transaction.message.accountKeys[usdc?2:1]='other';
    assert.equal(classifyTx(bad),'destination-or-asset');
    bad.meta.err={};
    assert.equal(classifyTx(bad),'failed');
    assert.equal(classify({...o,reference:'other'},sig,transaction(usdc)),'reference');
  }
  const bad=transaction(true);
  bad.meta.postTokenBalances[0].mint='other';
  assert.equal(classify({...order,asset:'USDC'},sig,bad),'token-account');
  await assert.rejects(walletRequest({...order,state:'estimate'}));
  await assert.rejects(walletRequest({...order,expires_at:new Date(0)}));
  const network=async method=>method==='getGenesisHash'?genesis:{value:[
    {owner:token,data:{parsed:{info:{decimals:6,isInitialized:true}}}},
    {owner:token,data:{parsed:{info:{mint,owner:treasury,state:'initialized'}}}}
  ]};
  for(const asset of ['SOL','USDC']){
    const preview=await walletRequest({...order,asset,expires_at:new Date(Date.now()+10000)},network);
    const request=new URL(preview.uri);
    assert.equal(request.pathname,treasury);
    assert.equal(request.searchParams.get('reference'),reference);
    assert.equal(request.searchParams.get('spl-token'),asset==='SOL'?null:mint);
    assert.match(preview.qr,/^data:image\/png;base64,/);
  }
});
test('concurrent settlement, exception audit, claim and transfer replay on disposable PostgreSQL',{skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
  const schema='qa_'+randomBytes(8).toString('hex');
  const c=await pool.connect();
  try{
    await c.query('CREATE SCHEMA '+schema);
    await c.query('SET search_path TO '+schema);
    for(const file of ['schema.sql',...['003_treasury_sandbox','009_cash_transfers_sandbox','013_receive_codes','014_preview_claims','016_cash','016_payment_routes','016_cash','016_payment_routes'].map(n=>'migrations/'+n+'.sql')])
      await c.query(await readFile(new URL('../'+file,import.meta.url),'utf8'));
    const db=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,options:'-c search_path='+schema});
    try{
      await c.query("INSERT INTO cash_accounts(owner_id) VALUES('a'),('b')");
      const id=randomUUID();
      await c.query(`INSERT INTO cash_crypto_orders(id,owner_id,request_id,reference,asset,cents,usd_price,units,state,created_at)
        VALUES($1,'a',$2,$3,'SOL',100,100,10000000,'pending',$4)`,[id,randomUUID(),reference,order.created_at]);
      const call=async(method,params)=>{
        if(method==='getGenesisHash')return genesis;
        assert.equal(params[1].commitment,'finalized');
        if(method==='getSignaturesForAddress')return [{signature:sig}];
        return transaction();
      };
      await assert.rejects(reconcile(db,id,sig,async()=>{throw Error('unavailable');}));
      await Promise.all(Array.from({length:6},()=>reconcile(db,id,sig,call)));
      assert.equal((await c.query("SELECT count(*) FROM cash_ledger")).rows[0].count,'1');
      assert.deepEqual(await scanOrder(db,id,call),['paid']);
      assert.deepEqual(await routeFor(db,reference),{product:'cash',order_id:id,subject_id:'a',settled_signature:sig});
      const other=newReference();
      await db.query("INSERT INTO solana_pay_routes VALUES($1,'fixture',$2,'b',NULL)",[other,id]);
      await assert.rejects(db.query("UPDATE solana_pay_routes SET settled_signature=$1 WHERE reference=$2",[sig,other]),{code:'23505'});
      await assert.rejects(db.query("INSERT INTO solana_pay_routes VALUES($1,'fixture',$2,'b',NULL)",[reference,randomUUID()]),{code:'23505'});
      const late=bs58.encode(randomBytes(64)),tx=transaction(false,3n);
      tx.transaction.signatures=[late];
      assert.equal(await reconcile(db,id,late,async method=>method==='getGenesisHash'?genesis:tx),'underpaid');
      assert.equal((await c.query('SELECT count(*) FROM cash_payment_audit')).rows[0].count,'2');
      const claim=()=>db.query("SELECT cash_claim_preview('b',$1)",[randomUUID()]);
      await Promise.all([claim(),claim()]);
      const key=randomUUID(),send=()=>db.query("SELECT cash_transfer_sandbox('b','a',$1,99)",[key]);
      await Promise.all([send(),send()]);
      await assert.rejects(db.query("SELECT cash_transfer_sandbox('b','a',$1,9999)",[randomUUID()]));
      assert.deepEqual((await c.query('SELECT balance_minor FROM cash_accounts ORDER BY owner_id')).rows.map(r=>r.balance_minor),['199','901']);
      const ticket=await receipt(db,'a',id);
      assert.equal(ticket.cash,'1.00');
      assert.equal(ticket.signature,sig);
      assert.equal(await receipt(db,'b',id),null);
      await assert.rejects(reserve(db,'a',randomUUID(),'1'));
      await db.query("INSERT INTO cash_accounts(owner_id) VALUES('pilot')");
      const keyTrial=randomUUID();
      const trials=await Promise.all(Array.from({length:4},()=>reserve(db,'pilot',keyTrial,'1')));
      assert.equal(new Set(trials.map(t=>t.id)).size,1);
      const pilot=trials[0],proof=bs58.encode(randomBytes(64));
      const txPilot=transaction(true,1000000n);
      txPilot.blockTime=Math.floor(pilot.created_at.getTime()/1000);
      txPilot.transaction.message.accountKeys[5]=pilot.reference;
      txPilot.transaction.signatures=[proof];
      const verify=async method=>{
        if(method==='getGenesisHash')return genesis;
        if(method==='getMultipleAccounts')return {value:[
          {owner:token,data:{parsed:{info:{decimals:6,isInitialized:true}}}},
          {owner:token,data:{parsed:{info:{mint,owner:treasury,state:'initialized'}}}}]};
        if(method==='getSignaturesForAddress')return [{signature:proof}];
        assert.equal(method,'getTransaction');
        return txPilot;
      };
      const originalMode=process.env.NODE_ENV;
      try {
        process.env.NODE_ENV='production';
        await assert.rejects(reconcilePendingTestOrders(db,verify));
        process.env.NODE_ENV='test';
        await assert.rejects(reconcilePendingTestOrders(db));
        await db.query('UPDATE cash_crypto_orders SET units=1 WHERE id=$1',[pilot.id]);
        await assert.rejects(reconcile(db,pilot.id,proof,verify),/quote mismatch/);
        await db.query('UPDATE cash_crypto_orders SET units=1000000 WHERE id=$1',[pilot.id]);
        const results=await Promise.all(Array.from({length:4},()=>reconcilePendingTestOrders(db,verify)));
        assert.ok(results.flat().some(x=>x.value?.[0]==='paid'));
        assert.deepEqual(await reconcilePendingTestOrders(db,verify),[]);
        assert.equal((await reviewCash(db)).missing_receipts,'0');
      } finally {
        if(originalMode===undefined)delete process.env.NODE_ENV;
        else process.env.NODE_ENV=originalMode;
      }
      const paid=await receipt(db,'pilot',pilot.id);
      assert.equal(paid.amount,'1.000000');
      assert.equal(paid.signature,proof);
      assert.equal(paid.cash,'1.00');
      assert.equal((await db.query("SELECT balance_minor FROM cash_accounts WHERE owner_id='pilot'")).rows[0].balance_minor,'100');
      await assert.rejects(reserve(db,'pilot',keyTrial,'1'));
    }finally{await db.end();}
  }finally{
    if(c.getTransactionStatus?.() === "E")await c.query("ROLLBACK");
    await c.query('DROP SCHEMA '+schema+' CASCADE');
    c.release();await pool.end();
  }
});
test('trial requires founder, production isolation, approvals and no test issuance',()=>{
 const env={NODE_ENV:'production',RAILWAY_ENVIRONMENT_NAME:'production',CASH_PAYMENT_NETWORK:'mainnet-beta',
 CASH_PILOT_AUTHORIZATION:'APPROVE_ONE_1AC_USDC_TEST',CASH_SECURITY_REVIEW:'verified',CASH_MERCHANT_REVIEW:'verified',
 CASH_SETTLEMENT_REVIEW:'verified',CASH_LEDGER_ISOLATED:'verified',AUTH_ISSUER:'https://issuer.test',
 CASH_FOUNDER_SUBJECT:'founder',CASH_PILOT_ID:randomUUID()};
 const owner=env.AUTH_ISSUER+'#founder';
 assert(approved(env,owner));
 assert(!approved(env,'other'));
 for(const k of Object.keys(env))assert(!approved({...env,[k]:''},owner));
 for(const patch of [{CASH_PAYMENT_NETWORK:'devnet'},{CASH_ENABLE_PREVIEW_CLAIMS:'true'},{RAILWAY_ENVIRONMENT_NAME:'staging'}])
   assert(!approved({...env,...patch},owner));
});

test('reject treasury-funded USDC and token accounts with delegated control',async()=>{
  const self=transaction(true);
  self.transaction.message.accountKeys[0]=treasury;
  assert.equal(classify({...order,asset:'USDC'},sig,self),'destination-or-asset');
  for(const risk of ['delegate','closeAuthority']){
    const network=async method=>method==='getGenesisHash'?genesis:{value:[
      {owner:token,data:{parsed:{info:{decimals:6,isInitialized:true}}}},
      {owner:token,data:{parsed:{info:{mint,owner:treasury,state:'initialized',[risk]:'unapproved'}}}}
    ]};
    await assert.rejects(checkNetwork('USDC',network),/USDC unavailable/);
  }
});
