// Build 012: opt-in first-party Cash integration. Sandbox only.
// No new identity provider, cross-app token sharing, or client-supplied prices.
import express from 'express';
import { createIdentityVerifier } from './identity.mjs';
import { availableMinor } from './policy.mjs';
import { redeemCash, RedemptionError } from './redemption.mjs';

const ALLOWED_APPS = new Set(['page','world','games','quest','space','design','nlc','nnb','hq1','hq2']);
const CLIENT = /^[a-zA-Z0-9_-]{3,100}$/;
export function parseAppClients(source, excluded = []) {
  const rows = JSON.parse(source || '[]');
  if (!Array.isArray(rows) || rows.length > ALLOWED_APPS.size) throw Error('Invalid Cash app configuration');
  const apps = new Set(), origins = new Set(), clients = new Set(excluded.filter(Boolean));
  return Object.freeze(rows.map(row => {
    if (!row || !ALLOWED_APPS.has(row.app) || apps.has(row.app) ||
        typeof row.client_id !== 'string' || !CLIENT.test(row.client_id) || clients.has(row.client_id) ||
        typeof row.origin !== 'string') throw Error('Invalid or duplicate Cash app registration');
    const url = new URL(row.origin);
    if (url.protocol !== 'https:' || url.origin !== row.origin || url.username || url.password ||
        origins.has(url.origin)) throw Error('Cash app requires a unique exact HTTPS origin');
    apps.add(row.app); origins.add(url.origin); clients.add(row.client_id);
    return Object.freeze({app:row.app,origin:url.origin,client_id:row.client_id});
  }));
}

export function attachAppCash(app, pool, env, authConfig, {account, catalog, redemptionEnabled, checkoutEnabled}) {
  if (env.CASH_ENABLE_APP_INTEGRATION !== 'true') return;
  if (env.NODE_ENV !== 'staging' || !authConfig.browserClient)
    throw Error('App integration requires isolated staging identity');
  const entries = parseAppClients(env.CASH_APP_CLIENTS_JSON, [authConfig.browserClient,env.CASH_TREASURY_CLIENT_ID]);
  if (!entries.length) throw Error('No approved Cash app clients configured');
  const byOrigin = new Map(entries.map(entry => [entry.origin, {
    ...entry, verify:createIdentityVerifier({...authConfig,browserClient:entry.client_id})
  }]));
  const router = express.Router();
  const fail = (res,status,error) => res.status(status).json({error});
  router.use((req,res,next)=>{
    const origin = req.get('origin');
    const entry = byOrigin.get(origin);
    res.vary('Origin');
    if (!entry) return fail(res,403,'Cash app origin not registered.');
    res.set('Access-Control-Allow-Origin',entry.origin);
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      res.set('Access-Control-Allow-Headers','Authorization, Content-Type');
      res.set('Access-Control-Max-Age','300');
      return res.sendStatus(204);
    }
    req.cashApp = entry;
    next();
  });
  router.use(async(req,res,next)=>{
    const header = req.get('authorization') || '';
    if (!header.startsWith('Bearer ')) return fail(res,401,'Secure 1AGE sign-in required.');
    try { req.ownerId = await req.cashApp.verify(header.slice(7)); }
    catch { return fail(res,401,'Invalid Cash app access token.'); }
    next();
  });
  const itemsFor = req => redemptionEnabled ? catalog.filter(item=>item.app===req.cashApp.app) : [];
  router.get('/me',async(req,res)=>{
    try {
      const current = await account(req.ownerId);
      const balance = Number(current.balance_minor);
      res.json({app:req.cashApp.app,balance_minor:availableMinor(balance),
        suspended:current.frozen || balance<0, sandbox:true,
        checkout_test_enabled:checkoutEnabled,redemption_enabled:itemsFor(req).length>0});
    } catch { fail(res,503,'Cash balance unavailable.'); }
  });
  router.get('/catalog',(req,res)=>{
    const items=itemsFor(req);
    res.json({app:req.cashApp.app,items,redemption_enabled:items.length>0,sandbox:true});
  });
  router.get('/entitlements',async(req,res)=>{
    try {
      const result=await pool.query('SELECT sku,app,granted_at FROM cash_entitlements WHERE owner_id=$1 AND app=$2 ORDER BY granted_at DESC LIMIT 100',[req.ownerId,req.cashApp.app]);
      res.json({app:req.cashApp.app,items:result.rows,sandbox:true});
    } catch { fail(res,503,'Cash entitlements unavailable.'); }
  });
  router.post('/redeem',express.json({limit:'8kb'}),async(req,res)=>{
    const catalog=itemsFor(req);
    if (!catalog.length) return fail(res,503,'Cash purchases not enabled for this app.');
    try {
      await account(req.ownerId);
      const item=await redeemCash(pool,{ownerId:req.ownerId,sku:req.body?.sku,requestKey:req.body?.request_key,catalog});
      res.status(item.replayed?200:201).json({...item,app:req.cashApp.app,sandbox:true});
    } catch(error) {
      if(error instanceof RedemptionError) return fail(res,error.status,error.message);
      fail(res,503,'Cash purchase unavailable.');
    }
  });
  app.use('/api/cash/apps',router);
}
