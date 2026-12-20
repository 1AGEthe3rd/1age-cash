// Rollback-only database smoke test, using isolated random sandbox identities.
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
if(process.env.NODE_ENV!=='staging'||process.env.CASH_ENABLE_TEST_CHECKOUT==='true'||!process.env.DATABASE_URL)throw Error('Staging only');
const c=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:true}:undefined});
await c.connect();
try{
 await c.query('BEGIN');
 const a='sandbox:smoke:'+randomUUID(),b='sandbox:smoke:'+randomUUID();
 await c.query('INSERT INTO cash_accounts(owner_id) VALUES($1),($2)',[a,b]);
 const claim=await c.query('SELECT cash_claim_preview($1,$2) AS ok',[a,randomUUID()]);
 assert.equal(claim.rows[0].ok,true);
 assert.equal((await c.query('SELECT cash_claim_preview($1,$2) AS ok',[a,randomUUID()])).rows[0].ok,false);
 const request=randomUUID();
 const send=()=>c.query('SELECT cash_transfer_sandbox($1,$2,$3,$4) AS ok',[a,b,request,300]);
 assert.equal((await send()).rows[0].ok,true);
 assert.equal((await send()).rows[0].ok,false);
 const balances=await c.query('SELECT owner_id,balance_minor FROM cash_accounts WHERE owner_id IN($1,$2)',[a,b]);
 const map=new Map(balances.rows.map(x=>[x.owner_id,Number(x.balance_minor)]));
 assert.equal(map.get(a),700);assert.equal(map.get(b),300);
 const ledger=await c.query('SELECT SUM(delta_minor)::text AS total,COUNT(*)::text AS entries FROM cash_ledger WHERE owner_id IN($1,$2)',[a,b]);
 assert.equal(ledger.rows[0].total,'1000');assert.equal(ledger.rows[0].entries,'3');
 console.log('Sandbox claim, replay, transfer and ledger smoke checks passed; rolling back.');
}finally{await c.query('ROLLBACK').catch(()=>{});await c.end();}
