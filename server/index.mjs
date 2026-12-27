/**
 * 1AGE Cash sandbox backend.
 * - NO live Stripe keys or charges. Explicitly requires sk_test_ key.
 * - NO wallet / crypto / peer transfers, no real funds or cash-out.
 * - Same-origin API expected behind a dedicated HTTPS reverse proxy.
 * - Production deployment forbidden pending payment-provider and legal review.
 */
import {productionConfig} from './production.mjs';
import {isFounder, reviewCash} from './readiness.mjs';
import {attachPilot} from './founder-payment.mjs';
import {attachEstimates} from './quotes.mjs';
import express from 'express';
import pg from 'pg';
import Stripe from 'stripe';
import { identityConfig, createIdentityVerifier } from './identity.mjs';
import { randomUUID, createHash } from 'node:crypto';
import {
  TEST_MAX_OUTSTANDING_MINOR, availableMinor,
  validateTopupAmount, validateRequestKey, refundDifference
} from './policy.mjs';
import { parseCatalog } from './catalog.mjs';
import { redeemCash, RedemptionError } from './redemption.mjs';
import { attachAppCash } from './app-integration.mjs';
import { attachTransfers } from './transfers.mjs';
import { attachTreasury } from './treasury.mjs';
import { attachCashSite } from './static-site.mjs';

const production=process.env.NODE_ENV==='production'||process.env.RAILWAY_ENVIRONMENT_NAME==='production';
const authEnv=production?productionConfig(process.env):process.env;
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL required');
const authConfig=identityConfig(authEnv);
const browserClient=authConfig.browserClient;
if (browserClient && browserClient !== '1age-cash') throw Error('Unexpected Cash browser client');

const checkoutEnabled = process.env.CASH_ENABLE_TEST_CHECKOUT === 'true';
const redemptionEnabled = process.env.CASH_ENABLE_REDEMPTION === 'true';
const redemptionCatalog = parseCatalog(process.env.CASH_CATALOG_JSON || '[]');
const key = process.env.STRIPE_SECRET_KEY;
if (key && !key.startsWith('sk_test_')) throw Error('Refusing to use a non-test Stripe secret key.');
if (checkoutEnabled && (!key || !process.env.STRIPE_WEBHOOK_SECRET ||
    !process.env.CASH_PUBLIC_URL?.startsWith('https://'))) {
  throw Error('Sandbox Checkout requires test Stripe key, webhook secret and HTTPS public URL.');
}
const stripe = key ? new Stripe(key) : null;
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 8,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined
});
const verifyIdentity = createIdentityVerifier(authConfig);
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Robots-Tag','noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});
const json = express.json({ limit: '16kb' });
function errorResponse(res, status, message) { res.status(status).json({ error: message }); }

// Bound memory and throttle authenticated writes per subject, across routes.
const buckets=new Map();
setInterval(()=>buckets.clear(),60000).unref();
function limited(key,limit){
  if(!buckets.has(key)&&buckets.size>=20000)return true;
  const count=(buckets.get(key)||0)+1;
  buckets.set(key,count);
  return count>limit;
}
app.use('/api/cash',(req,res,next)=>{
  if(req.path!=='/webhook'&&limited('ip:'+req.ip,600))return errorResponse(res,429,'Try again later.');
  next();
});
async function identity(req, res, next) {
  const authorization = req.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : null;
  if (!token) return errorResponse(res, 401, 'Secure 1AGE sign-in required.');
  try {
    req.ownerId = await verifyIdentity(token);
    if(req.method==='POST'&&limited('write:'+req.ownerId,30))return errorResponse(res,429,'Try again later.');
    next();
  } catch {
    errorResponse(res, 401, 'Invalid or expired secure identity.');
  }
}
async function account(ownerId, client = pool) {
  await client.query(
    'INSERT INTO cash_accounts(owner_id) VALUES($1) ON CONFLICT (owner_id) DO NOTHING',
    [ownerId]
  );
  const result = await client.query(
    'SELECT owner_id, balance_minor, frozen FROM cash_accounts WHERE owner_id=$1', [ownerId]);
  return result.rows[0];
}

app.get('/healthz', async (req,res)=>{
  if(production){
    try{await pool.query('SELECT 1 FROM cash_accounts,cash_ledger,cash_crypto_orders,cash_payment_audit,solana_pay_routes LIMIT 0');}
    catch{return res.status(503).json({status:'unavailable',accepts_live_payments:false});}
  }
  res.json({status:production?'payments-disabled':'sandbox',accepts_live_payments:false});
});
if(production)app.use('/api/cash',(req,res,next)=>
  ['GET','HEAD'].includes(req.method)?next():res.status(403).json({error:'Payments disabled'}));
app.get('/api/cash/identity-config', (req, res) => {
  if (!browserClient) return res.json({enabled:false});
  res.json({enabled:true, issuer:authConfig.issuer, clientId:browserClient});
});

const founder = owner => isFounder(owner, authConfig.issuer, process.env.CASH_FOUNDER_SUBJECT);
app.get('/api/cash/readiness', identity, async (req,res) => {
  if (!founder(req.ownerId)) return errorResponse(res,403,'Founder access required.');
  try { res.json(await reviewCash(pool)); }
  catch { errorResponse(res,503,'Reconciliation unavailable.'); }
});

app.get('/api/cash/me', identity, async (req, res) => {
  try {
    const current = await account(req.ownerId);
    const history = await pool.query(
      'SELECT id, delta_minor, kind, description, created_at FROM cash_ledger WHERE owner_id=$1 ORDER BY id DESC LIMIT 20',
      [req.ownerId]
    );
    const previewEnabled = process.env.CASH_ENABLE_TRANSFERS==='true' && process.env.CASH_ENABLE_PREVIEW_CLAIMS==='true';
    const previewClaimed = previewEnabled && (await pool.query('SELECT 1 FROM cash_preview_claims WHERE owner_id=$1',[req.ownerId])).rowCount>0;
    res.json({
      founder_readiness:founder(req.ownerId),
      preview_claim_enabled:previewEnabled,
      preview_claimed:previewClaimed,
      balance_minor: availableMinor(Number(current.balance_minor)),
      suspended: current.frozen || Number(current.balance_minor) < 0,
      debt_minor: Math.max(0, -Number(current.balance_minor)),
      checkout_test_enabled: checkoutEnabled,
      transfers_enabled: process.env.CASH_ENABLE_TRANSFERS === 'true',
      checkout_scope: createHash('sha256').update(req.ownerId).digest('hex'),
      redemption_enabled: redemptionEnabled && redemptionCatalog.length > 0,
      transactions: history.rows.map(row => ({
        receipt: '1AC-'+row.id, status:'posted', delta_minor: Number(row.delta_minor), kind: row.kind,
        reason: row.description, created_at: row.created_at
      }))
    });
  } catch (error) {
    console.error('cash account fetch error');
    errorResponse(res, 503, 'Cash account is temporarily unavailable.');
  }
});

// This list is server-owned. Products are not redeemable until an approved
// first-party catalog has been configured on the deployed API.
app.get('/api/cash/catalog', (req, res) => {
  res.json({ items: redemptionEnabled ? redemptionCatalog : [], redemption_enabled: redemptionEnabled && redemptionCatalog.length > 0 });
});

// Return evidence of existing internal entitlements only; no external game
// claims or purchase fulfilment should rely on client-visible flags alone.
app.get('/api/cash/entitlements', identity, async (req, res) => {
  try {
    const rows = await pool.query(
      'SELECT sku,app,granted_at FROM cash_entitlements WHERE owner_id=$1 ORDER BY granted_at DESC LIMIT 100',
      [req.ownerId]
    );
    res.json({ items: rows.rows });
  } catch (error) {
    console.error('Cash entitlement query failed');
    errorResponse(res, 503, 'Entitlements temporarily unavailable.');
  }
});

app.post('/api/cash/redeem', json, identity, async (req, res) => {
  if (!redemptionEnabled || !redemptionCatalog.length) {
    return errorResponse(res, 503, 'Cash redemptions are not enabled.');
  }
  try {
    const item = await redeemCash(pool, {
      ownerId: req.ownerId,
      sku: req.body?.sku,
      requestKey: req.body?.request_key,
      catalog: redemptionCatalog
    });
    return res.status(item.replayed ? 200 : 201).json(item);
  } catch (error) {
    if (error instanceof RedemptionError) return errorResponse(res, error.status, error.message);
    console.error('Cash redemption failed');
    return errorResponse(res, 503, 'Unable to complete Cash redemption.');
  }
});

// Resume the same server-owned order on retry; never generate a second
// Stripe session for the same request key. Test payments only.
app.post('/api/cash/checkout', json, identity, async (req, res) => {
  if (!checkoutEnabled || !stripe) return errorResponse(res, 503, 'Sandbox checkout is not enabled.');
  let amountCents, requestKey;
  try {
    amountCents = validateTopupAmount(req.body?.amount_cents);
    requestKey = validateRequestKey(req.body?.request_key);
  } catch {
    return errorResponse(res, 400, 'Invalid test checkout request.');
  }
  let client, order;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await account(req.ownerId, client);
    const locked = await client.query('SELECT balance_minor, frozen FROM cash_accounts WHERE owner_id=$1 FOR UPDATE', [req.ownerId]);
    const current = locked.rows[0];
    if (current.frozen || Number(current.balance_minor) < 0) {
      await client.query('ROLLBACK');
      return errorResponse(res, 403, 'Account is restricted.');
    }
    const existing = await client.query(
      'SELECT * FROM cash_orders WHERE owner_id=$1 AND request_key=$2',
      [req.ownerId, requestKey]
    );
    order = existing.rows[0];
    if (order && order.amount_cents !== amountCents) {
      await client.query('ROLLBACK');
      return errorResponse(res, 409, 'Checkout request amount differs from the original.');
    }
    if (!order) {
      const reserved = await client.query(
        "SELECT COALESCE(SUM(amount_cents),0) AS reserved FROM cash_orders WHERE owner_id=$1 AND state='pending' AND created_at>now()-interval '1 day'",
        [req.ownerId]
      );
      if (Number(current.balance_minor) + Number(reserved.rows[0].reserved) + amountCents > TEST_MAX_OUTSTANDING_MINOR) {
        await client.query('ROLLBACK');
        return errorResponse(res, 400, 'Sandbox Cash balance limit reached.');
      }
      const inserted = await client.query(
        'INSERT INTO cash_orders(id,owner_id,request_key,amount_cents) VALUES($1,$2,$3,$4) RETURNING *',
        [randomUUID(), req.ownerId, requestKey, amountCents]
      );
      order = inserted.rows[0];
    }
    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('cash checkout reservation error');
    return errorResponse(res, 503, 'Unable to reserve test checkout. Retry the same request.');
  } finally { client?.release(); }
  if (order.state !== 'pending') {
    return res.json({order_id:order.id, state:order.state, test_mode:true});
  }
  try {
    let session;
    if (order.stripe_session_id) {
      session = await stripe.checkout.sessions.retrieve(order.stripe_session_id);
    } else {
      // Fixed expiration from the database timestamp keeps retries identical
      // and the session inside the existing one-day reservation window.
      // Do not reuse an idempotency key after Stripe may have pruned it.
      const created = Math.floor(new Date(order.created_at).getTime()/1000);
      const age = Math.floor(Date.now()/1000)-created;
      if (Number.isSafeInteger(created) && age >= 86400)
        return res.json({order_id:order.id,state:'expired',test_mode:true});
      if (!Number.isSafeInteger(created) || age > 3600 || age < -60)
        return errorResponse(res, 409, 'Checkout reservation requires review; no new payment was created.');
      session = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        expires_at: created + 23*3600,
        client_reference_id: order.id,
        line_items: [{
          price_data: {
            currency: 'usd', unit_amount: amountCents,
            product_data: { name: '1AGE Cash sandbox credits', description: 'Nonredeemable internal test credits; no real value.' }
          },
          quantity: 1
        }],
        metadata: { order_id: order.id, product: 'oneage_cash_test' },
        success_url: process.env.CASH_PUBLIC_URL + '?checkout=return',
        cancel_url: process.env.CASH_PUBLIC_URL + '?checkout=cancelled'
      }, { idempotencyKey: 'cash_sandbox_' + order.id });
      const saved = await pool.query(
        'UPDATE cash_orders SET stripe_session_id=$1 WHERE id=$2 AND (stripe_session_id IS NULL OR stripe_session_id=$1) RETURNING id',
        [session.id, order.id]
      );
      if (!saved.rowCount) throw Error('Checkout session conflict');
    }
    if (session.livemode !== false || session.client_reference_id !== order.id ||
        session.metadata?.order_id !== order.id || session.metadata?.product !== 'oneage_cash_test' ||
        session.mode !== 'payment' || session.currency !== 'usd' || session.amount_total !== amountCents)
      throw Error('Checkout session mismatch');
    if (session.status !== 'open' || session.payment_status === 'paid')
      return res.json({order_id:order.id,state:session.status==='expired'?'expired':'processing',test_mode:true});
    const url = new URL(session.url);
    if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com')
      throw Error('Unexpected checkout URL');
    res.json({ url:session.url, order_id:order.id, state:'pending', test_mode:true });
  } catch (error) {
    console.error('stripe sandbox checkout error');
    errorResponse(res, 503, 'Stripe test checkout is temporarily unavailable. Retry the same request.');
  }
});

app.post('/api/cash/webhook', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return errorResponse(res, 503, 'Webhook is disabled.');
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    return errorResponse(res, 400, 'Webhook signature verification failed.');
  }
  // Sandbox test events only, never mix live and test ledgers.
  if (event.livemode !== false) return errorResponse(res, 400, 'Live payment events are not accepted.');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const eventInsert = await client.query(
      'INSERT INTO cash_stripe_events(event_id,type) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_id',
      [event.id, event.type]
    );
    if (!eventInsert.rowCount) {
      await client.query('COMMIT');
      return res.json({ received: true, duplicate: true });
    }
    if (['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) {
      const session = event.data.object;
      const orderId = session.metadata?.order_id;
      const result = await client.query('SELECT * FROM cash_orders WHERE id::text=$1 FOR UPDATE', [orderId]);
      const order = result.rows[0];
      if (!order || session.id !== order.stripe_session_id ||
          session.client_reference_id !== order.id ||
          session.mode !== 'payment' || session.currency !== 'usd' ||
          session.amount_total !== order.amount_cents ||
          session.payment_status !== 'paid' ||
          session.metadata?.product !== 'oneage_cash_test' ||
          typeof session.payment_intent !== 'string') {
        throw Error('Unmatched or unpaid Stripe session; defer webhook for investigation.');
      }
      if (order.granted_minor === 0) {
        const locked = await client.query('SELECT balance_minor,frozen FROM cash_accounts WHERE owner_id=$1 FOR UPDATE', [order.owner_id]);
        if (!locked.rowCount || locked.rows[0].frozen ||
            Number(locked.rows[0].balance_minor) + order.amount_cents > TEST_MAX_OUTSTANDING_MINOR) {
          throw Error('Credit limit exceeded or account frozen; manual review required.');
        }
        await client.query(
          "UPDATE cash_orders SET granted_minor=$1,state='paid',stripe_payment_intent_id=$2 WHERE id=$3",
          [order.amount_cents, session.payment_intent, order.id]
        );
        await client.query('UPDATE cash_accounts SET balance_minor=balance_minor+$1,updated_at=now() WHERE owner_id=$2',
          [order.amount_cents, order.owner_id]);
        await client.query('INSERT INTO cash_ledger(owner_id,delta_minor,kind,source_key,description) VALUES($1,$2,$3,$4,$5)',
          [order.owner_id, order.amount_cents, 'stripe_test_credit', 'checkout:' + order.id, 'Stripe sandbox top-up']);
      }
    } else if (event.type === 'charge.refunded') {
      const charge = event.data.object;
      const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : null;
      if (!paymentIntentId) throw Error('Refund without payment intent: manual investigation.');
      const result = await client.query(
        'SELECT * FROM cash_orders WHERE stripe_payment_intent_id=$1 FOR UPDATE', [paymentIntentId]);
      const order = result.rows[0];
      if (!order || !order.granted_minor || charge.currency !== 'usd' || charge.amount !== order.amount_cents) {
        throw Error('Refund event arrived before its matching credit or differs from original amount.');
      }
      const refund = refundDifference(order.amount_cents,order.refunded_minor,charge.amount_refunded);
      if (refund > 0) {
        await client.query(
          "UPDATE cash_orders SET refunded_minor=$1,state=CASE WHEN $1=amount_cents THEN 'refunded' ELSE 'partially_refunded' END WHERE id=$2",
          [charge.amount_refunded,order.id]);
        await client.query(
          'UPDATE cash_accounts SET balance_minor=balance_minor-$1, frozen=(frozen OR balance_minor-$1<0),updated_at=now() WHERE owner_id=$2',
          [refund,order.owner_id]);
        await client.query('INSERT INTO cash_ledger(owner_id,delta_minor,kind,source_key,description) VALUES($1,$2,$3,$4,$5)',
          [order.owner_id,-refund,'stripe_test_refund','refund:'+order.id+':'+charge.amount_refunded,'Stripe sandbox refund reversal']);
      }
    } else if (event.type === 'charge.dispute.created') {
      const paymentIntentId = event.data.object.payment_intent;
      if (typeof paymentIntentId === 'string') {
        await client.query(
          'UPDATE cash_accounts SET frozen=TRUE,updated_at=now() WHERE owner_id IN (SELECT owner_id FROM cash_orders WHERE stripe_payment_intent_id=$1)',
          [paymentIntentId]);
      }
      // Disputes are frozen for manual investigation. Do not auto-unfreeze.
    }
    await client.query('COMMIT');
    res.json({ received: true });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('cash webhook deferred for investigation');
    errorResponse(res, 503, 'Webhook deferred for secure review.');
  } finally { client?.release(); }
});

// The same-origin Cash page can be served from a future HTTPS API host.
// No DNS change occurs by adding these routes.
attachAppCash(app, pool, process.env, authConfig, {account, catalog:redemptionCatalog, redemptionEnabled, checkoutEnabled});
attachTransfers(app, pool, process.env, {identity,json,account,browserClient});
attachTreasury(app, pool, process.env, authConfig, json);
if(!production)attachEstimates(app,pool,{identity,json,account});
attachPilot(app,pool,{identity,json});
attachCashSite(app);

const port = Number(process.env.PORT || 4242);
export {pool};
export const server=app.listen(port, () => console.log('1AGE Cash API listening on port ' + port));
