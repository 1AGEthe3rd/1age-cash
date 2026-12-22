import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {productionConfig} from './production.mjs';

export async function migrate(client){
  await client.query('BEGIN');
  try{
    await client.query("SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='60s'; SET LOCAL search_path=public,pg_catalog");
    await client.query('SELECT pg_advisory_xact_lock(130013)');
    const {rows:[state]}=await client.query(`SELECT current_setting('server_version_num')::int AS version,
      to_regclass('cash_preview_claims') IS NOT NULL OR to_regclass('cash_treasury_issuance') IS NOT NULL
      OR to_regclass('cash_transfers') IS NOT NULL AS sandbox`);
    if(state.sandbox||state.version<180000||state.version>=190000)throw Error('Unexpected database');
    // Table definitions only. Never run staging issuance, transfers or smoke fixtures.
    const read=name=>readFile(new URL(name,import.meta.url),'utf8');
    await client.query(await read('./schema.sql'));
    for(const name of ['016_cash','016_payment_routes']){
      const sql=await read('./migrations/'+name+'.sql');
      const body=sql.match(/^(?:--[^\n]*\n)*BEGIN;([\s\S]*)COMMIT;\s*$/);
      if(!body)throw Error('Unexpected migration wrapper');
      await client.query(body[1]);
    }
    await client.query(`REVOKE ALL ON cash_accounts,cash_ledger,cash_crypto_orders,cash_payment_audit,solana_pay_routes FROM PUBLIC`);
    const conflicts=await client.query(`SELECT 1 FROM cash_crypto_orders o
      LEFT JOIN solana_pay_routes r USING(reference)
      LEFT JOIN cash_payment_audit a ON a.order_id=o.id AND a.outcome='paid'
      WHERE r.reference IS NULL OR r.settled_signature IS DISTINCT FROM a.signature
      OR (o.state='paid') IS DISTINCT FROM (a.signature IS NOT NULL) LIMIT 1`);
    if(conflicts.rowCount)throw Error('Inconsistent settlement records');
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let client;
  try{
    productionConfig(process.env);
    client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,
      ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:true}:undefined});
    await client.connect();
    await migrate(client);
    console.log('Production Cash migration complete');
  }catch{
    console.error('Production migration failed. Check production target, payment locks and ledger integrity.');
    process.exitCode=1;
  }finally{await client?.end();}
}
