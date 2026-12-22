import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {generateKeyPair,SignJWT} from 'jose';
import {productionConfig,pageAuth} from '../production.mjs';
import {identityConfig,createIdentityVerifier} from '../identity.mjs';
import {migrate} from '../migrate-production.mjs';

const env={NODE_ENV:'production',RAILWAY_ENVIRONMENT_NAME:'production',
 RAILWAY_ENVIRONMENT_ID:'9582e906-a7bf-4009-9cb6-68a28fd0caa2',
 RAILWAY_SERVICE_ID:'589686cb-2d66-4d3b-a8da-ffbcac881980',
 DATABASE_URL:'postgresql://test:'+randomUUID()+'@postgres-g1i9.railway.internal:5432/railway',
 AUTH_AUDIENCE:'cash-api'};
test('production rejects staging, incorrect database and enabled features',()=>{
 for(const change of [{NODE_ENV:'staging'},{RAILWAY_ENVIRONMENT_ID:''},{RAILWAY_SERVICE_ID:''},
  {DATABASE_URL:env.DATABASE_URL+'?host=other'},{DATABASE_URL:env.DATABASE_URL.replace('postgres-g1i9','postgres')},
  {CASH_ENABLE_TRANSFERS:'true'},{CASH_ENABLE_PREVIEW_CLAIMS:'true'},{CASH_ENABLE_TEST_CHECKOUT:'true'},
  {CASH_PILOT_AUTHORIZATION:'APPROVE_ONE_1AC_USDC_TEST'},{CASH_PAYMENT_NETWORK:'devnet'},
  {AUTH_ISSUER:'https://example.org'},{AUTH_AUDIENCE:'account'},{AUTH_BROWSER_CLIENT_ID:'1age-page'}])
  assert.throws(()=>productionConfig({...env,...change}));
});
test('shared Page issuer requires Cash bearer, client and audience',async()=>{
 const config=identityConfig(productionConfig(env));
 const {publicKey,privateKey}=await generateKeyPair('RS256');
 const verify=createIdentityVerifier(config,publicKey);
 const sign=claims=>new SignJWT({azp:'1age-cash',typ:'Bearer',aud:'cash-api',...claims})
  .setProtectedHeader({alg:'RS256'}).setIssuer(pageAuth.AUTH_ISSUER).setSubject('qa')
  .setIssuedAt().setExpirationTime('5m').sign(privateKey);
 assert.equal(await verify(await sign({})),pageAuth.AUTH_ISSUER+'#qa');
 for(const claims of [{azp:'1age-page'},{aud:'account'},{typ:'ID'}])await assert.rejects(verify(await sign(claims)));
});
test('isolated PostgreSQL 18 migration, rollback and rerun',{skip:!process.env.CASH_TEST_PG18_SOCKET},async()=>{
 const host=process.env.CASH_TEST_PG18_SOCKET;
 assert.match(host,/^\/tmp\/tmp\.[a-zA-Z0-9]+$/);
 const c=new pg.Client({host,user:'postgres',database:'postgres',port:57291});
 await c.connect();
 try{
  assert.equal((await c.query("SELECT to_regclass('cash_accounts') AS existing")).rows[0].existing,null);
  await migrate(c);
  await c.query("INSERT INTO cash_accounts(owner_id,balance_minor) VALUES ('fixture',100)");
  await c.query("INSERT INTO cash_ledger(owner_id,delta_minor,kind,source_key,description) VALUES ('fixture',100,'purchase','qa','fixture')");
  await c.query("INSERT INTO cash_crypto_orders(id,owner_id,request_id,reference,asset,cents,usd_price,units) VALUES(gen_random_uuid(),'fixture',gen_random_uuid(),'ref','USDC',100,1,1000000)");
  await migrate(c);
  assert.deepEqual((await c.query('SELECT balance_minor,(SELECT count(*) FROM cash_ledger) AS entries,(SELECT count(*) FROM solana_pay_routes) AS routes FROM cash_accounts')).rows,[{balance_minor:'100',entries:'1',routes:'1'}]);
  await c.query("UPDATE solana_pay_routes SET subject_id='other'");
  await assert.rejects(migrate(c),/collision/);
  assert.equal((await c.query('SELECT subject_id FROM solana_pay_routes')).rows[0].subject_id,'other');
  await c.query('CREATE TABLE cash_preview_claims(id int)');
  await assert.rejects(migrate(c),/Unexpected database/);
 }finally{await c.end();}
});
