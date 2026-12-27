import https from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';

test('signed Cash API, concurrent account opening, private receipts, expiring codes and locked estimates',
  {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const schema='qa_'+randomUUID().replaceAll('-','');
  const url=new URL(process.env.TEST_DATABASE_URL);
  const admin=new pg.Client({connectionString:url.href});
  await admin.connect();
  await admin.query('CREATE SCHEMA '+schema);
  url.searchParams.set('options','-c search_path='+schema);
  const db=new pg.Client({connectionString:url.href});
  await db.connect();
  const issuer='https://test.invalid/realms/1age';
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const jwk=await exportJWK(publicKey);
  const sign=sub=>new SignJWT({typ:'Bearer',azp:'1age-cash'}).setSubject(sub).setIssuer(issuer)
    .setAudience('cash-api').setIssuedAt().setExpirationTime('5m').setProtectedHeader({alg:'RS256'}).sign(privateKey);
  const original=globalThis.fetch;
  const originalGet=https.get;
  https.get=address=>{
    assert.equal(address,issuer+'/keys');
    const req=new EventEmitter();
    const stream=Readable.from([Buffer.from(JSON.stringify({keys:[jwk]}))]);
    stream.statusCode=200;
    queueMicrotask(()=>req.emit('response',stream));
    return req;
  };
  syncBuiltinESMExports();
  let price='100';
  globalThis.fetch=async(url,init)=>{
    if(String(url)===issuer+'/keys')return Response.json({keys:[jwk]});
    if(String(url)==='https://api.coinbase.com/v2/prices/SOL-USD/spot')
      return Response.json({data:{amount:price,currency:'USD',base:'SOL'}},{headers:{date:new Date().toUTCString()}});
    throw Error('Unexpected external request');
  };
  Object.assign(process.env,{DATABASE_URL:url.href,PORT:'0',NODE_ENV:'staging',AUTH_BROWSER_CLIENT_ID:'1age-cash',
    AUTH_ISSUER:issuer,AUTH_JWKS_URL:issuer+'/keys',AUTH_AUDIENCE:'cash-api',
    CASH_ENABLE_TRANSFERS:'true',CASH_ENABLE_PREVIEW_CLAIMS:'true',CASH_ENABLE_TEST_CHECKOUT:'false'});
  let server,pool;
  try{
    for(const file of ['schema.sql',...['003_treasury_sandbox','009_cash_transfers_sandbox','013_receive_codes','014_preview_claims','016_cash','016_payment_routes'].map(n=>'migrations/'+n+'.sql')])
      await db.query(await readFile(new URL('../'+file,import.meta.url),'utf8'));
    ({server,pool}=await import('../index.mjs'));
    const a=await sign('account-001'),b=await sign('account-002');
    const call=async(token,path,body,status=200)=>{
      const response=await original('http://127.0.0.1:'+server.address().port+'/api/cash/'+path,{
        method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      assert.equal(response.status,status,path);
      return response.json();
    };
    await call('bad','me',undefined,401);
    await call('bad','readiness',undefined,401);
    await call(a,'readiness',undefined,403);
    process.env.CASH_FOUNDER_SUBJECT='account-001';
    await call(b,'readiness',undefined,403);
    const report=await call(a,'readiness');
    assert.equal(report.issuance,false);
    assert.equal(report.missing_receipts,'0');
    delete process.env.CASH_FOUNDER_SUBJECT;
    await Promise.all([call(a,'me'),call(a,'me'),call(b,'me')]);
    assert.equal((await db.query('SELECT count(*) FROM cash_accounts')).rows[0].count,'2');
    await call(a,'preview-claim',{},201);
    await call(a,'preview-claim',{});
    const {receive_code}=await call(b,'receive-code',{temporary:true},201);
    const transfer={request_id:randomUUID(),amount_minor:155,receive_code};
    await call(a,'transfer',transfer,201);
    await db.query("UPDATE cash_temp_codes SET expires_at=now()-interval '1 hour'");
    await call(a,'transfer',transfer);
    await call(a,'transfer',{...transfer,request_id:randomUUID()},409);
    const sender=await call(a,'me'), recipient=await call(b,'me');
    assert.equal(sender.balance_minor,845);
    assert.equal(recipient.balance_minor,155);
    assert.equal(recipient.transactions.length,1);
    assert.notEqual(sender.transactions[0].receipt,recipient.transactions[0].receipt);
    const request={asset:'SOL',cents:500,request_id:randomUUID()};
    const quote=await call(a,'estimate',request);
    assert.equal(quote.amount,'0.050000000');
    assert.equal(quote.payable,false);
    assert.equal(quote.reference,undefined);
    price='50';
    assert.deepEqual(await call(a,'estimate',request),quote);
    assert.deepEqual(await call(a,'estimate'),quote);
    assert.deepEqual(await call(b,'estimate'),{payable:false});
    await call(a,'estimate',{...request,cents:-1},400);
  }finally{
    https.get=originalGet;syncBuiltinESMExports();
    globalThis.fetch=original;
    server?.close();await pool?.end();await db.end();
    await admin.query('DROP SCHEMA '+schema+' CASCADE');
    await admin.end();
  }
});
