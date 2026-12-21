// Explicit staging migration runner; not invoked by the existing production path.
import pg from 'pg';
import { readFile } from 'node:fs/promises';
if(process.env.NODE_ENV!=='staging'||process.env.CASH_ENABLE_TEST_CHECKOUT==='true'||!process.env.DATABASE_URL)
  throw Error('Requires staging database and disabled checkout');
const client=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:true}:undefined});
await client.connect();
try{
  await client.query('SELECT pg_advisory_lock(130013)');
  for(const name of ['003_treasury_sandbox.sql','009_cash_transfers_sandbox.sql','013_receive_codes.sql','014_preview_claims.sql','016_cash.sql','016_payment_routes.sql']){
    try{
      await client.query(await readFile(new URL('./migrations/'+name,import.meta.url),'utf8'));
      console.log('Applied '+name);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
  }
}finally{await client.end();}
