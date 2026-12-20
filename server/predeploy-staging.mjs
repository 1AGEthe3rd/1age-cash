import pg from 'pg';
import {readFile} from 'node:fs/promises';
if(process.env.NODE_ENV!=='staging'||process.env.CASH_ENABLE_TEST_CHECKOUT==='true'||!process.env.DATABASE_URL)throw Error('Staging only');
const sql=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
for(let i=0;i<20;i++){
 const c=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:true}:undefined});
 try{await c.connect();await c.query('BEGIN');await c.query(sql);await c.query('COMMIT');console.log('Cash schema applied');break;}
 catch(e){await c.query('ROLLBACK').catch(()=>{});if(i===19)throw Error('Cash schema migration failed: '+(e.code||'connection error'));await new Promise(r=>setTimeout(r,3000));}
 finally{await c.end().catch(()=>{});}
}
await import('./migrate-transfers.mjs');
await import('./smoke-transfers.mjs');
