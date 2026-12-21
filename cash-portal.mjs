import {launch,bindCash} from './cash-entry.mjs';
// Cash-native account actions over the *actual* approved 1AGE World runtime.
// Never invent a replacement sphere, starfield, or generic Godot/WebGL fallback.

import { initializeIdentity } from './cash-identity.mjs';
const root = document.querySelector('#cash-scene');
const status = document.querySelector('#cash-connection');
const label = document.querySelector('#cash-balance');
const caption = document.querySelector('#cash-balance-caption');
const dialog = document.querySelector('#cash-panel');
const content = document.querySelector('#cash-panel-content');
const title = document.querySelector('#cash-panel-title');
const hint = document.querySelector('#cash-hint');
const actions = [...document.querySelectorAll('#cash-actions button')];
const stationDialog = document.querySelector('#cash-stations');
const walletTrigger = document.querySelector('#cash-core-label');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const tabs = ['balance', 'add', 'send','receive','activity', 'use'];
const entryParams = new URLSearchParams(location.search);
// Keep only allowlisted navigation preferences through Keycloak's existing
// root callback; never store credentials or modify the registered redirect.
const loginNavKey = 'oneage.cash.login-navigation';
try {
  const callback = new URLSearchParams(location.hash.slice(1));
  const saved = sessionStorage.getItem(loginNavKey);
  sessionStorage.removeItem(loginNavKey);
  if (saved && callback.has('code') && callback.has('state')) {
    const nav = JSON.parse(saved);
    if (nav.view === 'account') entryParams.set('view','account');
    if (tabs.includes(nav.station)) entryParams.set('station',nav.station);
  }
} catch { /* Navigation recovery is optional, not an authentication mechanism. */ }
const checkoutReturn = ['return','cancelled'].includes(entryParams.get('checkout'));
const accountOnly = entryParams.get('view') === 'account' || checkoutReturn;
const initialStation = checkoutReturn ? 'add' : tabs.includes(entryParams.get('station')) ? entryParams.get('station') : 'balance';
const panelNav = document.querySelector('#cash-panel-nav');
const panelButtons = [...panelNav.querySelectorAll('button')];
document.body.classList.toggle('cash-account-only', accountOnly);
let entryNotice = checkoutReturn ? (entryParams.get('checkout') === 'return'
  ? 'Returned from Stripe. Only a verified server transaction can credit Cash. Resume your test checkout to check its status.'
  : 'Checkout was closed. Resume your existing test checkout if you wish.') : '';

const hologramMenu = document.querySelector('#oneage-hologram-menu');
let panelTrigger = null, activePanel = 'balance', accountRevision = 0;
let authState = 'loading';
const state = { account: null, connected: false, checkoutEnabled: false, redemptionEnabled: false, busy: false, selected: 'balance' };
const amount = n => {
  const digits=String(Math.abs(n)).padStart(3,'0');
  return (n<0?'-':'')+digits.slice(0,-2)+'.'+digits.slice(-2);
};
const textNode = (tag, value, className = '') => {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
};
const note = (message) => textNode('p', message, 'pending-state');
const paragraph = (message) => textNode('p', message, 'panel-text');

async function bearer() {
  // A verified account SDK must provide a short-lived credential in memory.
  // No localStorage tokens, demo passwords or browser-generated account identities.
  const getToken = window.OneAgeIdentity?.getAccessToken;
  return typeof getToken === 'function' ? await getToken() : null;
}

async function api(path, payload) {
  const token = await bearer();
  if (!token) throw Error('Sign-in with a secure 1AGE identity is not connected yet.');
  const response = await fetch('/api/cash/' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(12000)
  });
  if (!(response.headers.get('content-type') || '').includes('application/json')) {
    throw Error('The secure Cash backend is not connected to this website.');
  }
  const result = await response.json();
  if (!response.ok) { const error=Error(result.error || 'Unable to connect to your Cash account.'); error.status=response.status; throw error; }
  return result;
}
async function loadAccount() {
  const revision = ++accountRevision;
  try {
    const info = await api('me');
    if (revision !== accountRevision) return;
    if (!Number.isSafeInteger(info.balance_minor) || !Array.isArray(info.transactions)) throw Error('Invalid account response');
    state.connected = true;
    state.account = info;
    status.textContent = info.suspended ? 'Account temporarily limited' : 'Account connected';
    status.classList.toggle('connected', !info.suspended);
    label.textContent = amount(Math.max(0, info.balance_minor));
    caption.textContent = '1AGE Cash credits';
    state.checkoutEnabled = info.checkout_test_enabled === true;
    state.redemptionEnabled = info.redemption_enabled === true;
  } catch {
    if (revision !== accountRevision) return;
    state.connected = false;
    state.account = null;
    state.checkoutEnabled = false;
    state.redemptionEnabled = false;
    status.classList.remove('connected');
    status.textContent = 'Secure account not connected';
    label.textContent = '—';
    caption.textContent = 'Sign in required for your balance';
  }
}
function appendIdentityAction() {
  const identity = window.OneAgeIdentity;
  if (!identity) { content.append(note(authState === 'loading' ? 'Connecting identity…' : 'Secure sign-in is unavailable on this preview.')); return; }
  const signed = identity.signedIn();
  const button = textNode('button',signed ? 'Sign out' : 'Sign in to 1AGE','panel-action');
  button.type = 'button';
  button.addEventListener('click',async()=>{
    button.disabled = true;
    try {
      if (signed) await identity.logout();
      else {
        try { sessionStorage.setItem(loginNavKey,JSON.stringify({view:accountOnly?'account':'world',station:state.selected})); } catch {}
        await identity.login();
      }
    } catch { content.append(note('Unable to complete sign-in or sign-out. Try again.')); }
    finally { button.disabled = false; }
  });
  content.append(button);
}
function appendSandboxTransfers(mode='balance') {
  const scope=state.account?.checkout_scope;
  if(!state.account?.transfers_enabled||!scope||state.account.suspended) {content.append(note('Test transfers unavailable.'));return;}
  const region=textNode('section',undefined,'cash-transfer-panel');
  region.append(textNode('h2','Send or receive test Cash'),paragraph('Sandbox credits only. Share your receive code with someone you trust. Confirm their code before sending.'));
  const receive=textNode('button','Show my receive code','panel-action');
  receive.type='button';
  const code=textNode('input');code.readOnly=true;code.hidden=true;code.setAttribute('aria-label','Your Cash receive code');
  const temp=textNode('button','New 15-minute code','panel-action');
  const copy=textNode('button','Copy code','panel-action');
  const expiry=paragraph('');
  copy.hidden=true;
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(code.value);copy.textContent='Copied';}
    catch{code.select();copy.textContent='Select and copy';}
  };
  for(const trigger of [receive,temp])trigger.addEventListener('click',async()=>{
    temp.disabled=receive.disabled=true;
    try {
      const result=await api('receive-code',{temporary:trigger===temp});
      if(state.account?.checkout_scope!==scope||!region.isConnected)return;
      if(result.sandbox!==true||typeof result.receive_code!=='string')throw Error('Invalid receive code response');
      expiry.textContent=result.expires_at?'Expires '+new Date(result.expires_at).toLocaleTimeString():'Your reusable code';
      copy.hidden=false;copy.textContent='Copy code';
      code.value=result.receive_code;code.hidden=false;code.focus();code.select();
    }catch(error){if(region.isConnected)region.append(note(error.message));}
    finally{temp.disabled=receive.disabled=false;}
  });
  if(mode!=='send')region.append(receive,temp,expiry,code,copy);
  if(mode==='receive'){content.append(region);return;}
  const form=textNode('form');
  const recipientLabel=textNode('label','Recipient receive code');
  const recipient=textNode('input');recipient.required=true;recipient.maxLength=36;recipient.autocomplete='off';recipient.spellcheck=false;
  recipientLabel.append(recipient);
  const amountLabel=textNode('label','Cash amount');
  const value=textNode('input');value.required=true;value.inputMode='decimal';value.maxLength=6;value.placeholder='1.00';
  amountLabel.append(value);
  const submit=textNode('button','Review transfer','panel-action');submit.type='submit';
  const feedback=textNode('p');feedback.setAttribute('role','status');
  form.append(recipientLabel,amountLabel,submit,feedback);region.append(form);content.append(region);
  const key='oneage.cash.transfer.'+scope;
  let pending=null,review=null;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function lockPending(){
    recipient.value=pending.receive_code;value.value=amount(pending.amount_minor);
    recipient.readOnly=true;value.readOnly=true;submit.textContent='Retry confirmed transfer';
  }
  try {
    const saved=sessionStorage.getItem(key);
    if(saved){
      pending=JSON.parse(saved);
      if(!uuid.test(pending.receive_code)||!uuid.test(pending.request_id)||!Number.isSafeInteger(pending.amount_minor)||pending.amount_minor<1||pending.amount_minor>25000)throw Error('Invalid saved transfer');
      lockPending();
    }
  }catch{submit.disabled=true;feedback.textContent='Transfer recovery storage unavailable.';return;}
  form.addEventListener('input',()=>{if(!pending){review=null;submit.textContent='Review transfer';feedback.textContent='';}});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(state.busy||state.account?.checkout_scope!==scope||!state.account?.transfers_enabled||state.account.suspended)return;
    if(!pending){
      const target=recipient.value.trim().toLowerCase(),raw=value.value.trim();
      if(!uuid.test(target)||!/^\d{1,3}(\.\d{1,2})?$/.test(raw)){feedback.textContent='Enter a valid receive code and Cash amount.';return;}
      const [whole,fraction='']=raw.split('.');
      const minor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
      if(minor<1||minor>25000||minor>state.account.balance_minor){feedback.textContent='Amount exceeds available sandbox Cash or transfer limit.';return;}
      if(!review||review.receive_code!==target||review.amount_minor!==minor){
        review={receive_code:target,amount_minor:minor};submit.textContent='Confirm send '+amount(minor)+' Cash';
        feedback.textContent='Confirm '+amount(minor)+' Cash to '+target+'.';return;
      }
      const request={...review,request_id:crypto.randomUUID()};
      try{sessionStorage.setItem(key,JSON.stringify(request));}catch{feedback.textContent='Unable to save transfer request safely.';return;}
      pending=request;lockPending();
    }
    state.busy=true;submit.disabled=true;
    try{
      const result=await api('transfer',pending);
      if(result.sandbox!==true||result.request_id!==pending.request_id||typeof result.transferred!=='boolean')throw Error('Unverified transfer response');
      sessionStorage.removeItem(key);pending=null;review=null;
      await loadAccount();
      if(region.isConnected&&state.account?.checkout_scope===scope){renderPanel('balance');content.prepend(note('Transfer recorded. Balance refreshed from the server.'));}
    }catch(error){
      if(error.status===409){
        try{sessionStorage.removeItem(key);pending=null;review=null;recipient.readOnly=false;value.readOnly=false;submit.textContent='Review transfer';}catch{}
      }
      if(region.isConnected)feedback.textContent=error.message;
    }finally{state.busy=false;submit.disabled=false;}
  });
}
function appendRefresh() {
  const button = textNode('button','Refresh account','panel-action cash-refresh');
  button.type = 'button';
  button.disabled = !window.OneAgeIdentity?.signedIn();
  button.addEventListener('click',async()=>{
    button.disabled = true;
    const current = activePanel;
    await loadAccount();
    if (dialog.open && activePanel === current) renderPanel(current);
  });
  content.append(button);
}
function activate(name, open = true) {
  if (!tabs.includes(name)) name = 'balance';
  state.selected = name;
  for (const item of actions) item.setAttribute('aria-current', item.dataset.action === name ? 'true' : 'false');
  hint.textContent = ({ send:'Send test Cash',receive:'Receive test Cash',balance:'See your available 1AGE Cash', add:'Add credits with a secure checkout', activity:'Review your Cash history', use:'Use Cash in eligible 1AGE apps' })[name];
  if (open) renderPanel(name);
}
function renderPanel(name) {
  activePanel = name;
  panelNav.hidden = !tabs.includes(name);
  for (const button of panelButtons) button.setAttribute('aria-current',button.dataset.panelStation === name ? 'true':'false');
  title.textContent = ({balance:'Cash Balance',add:'Buy',send:'Send',receive:'Receive',activity:'History',use:'Use Cash',about:'About 1AGE Cash',menu:'1AGE'})[name] || '1AGE Cash';
  // Restore focus to the original scene control, even after switching from
  // the 1AGE hologram menu into its settings view while the dialog is open.
  if (!dialog.open) panelTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  content.replaceChildren();
  hologramMenu?.setAttribute('aria-expanded', name === 'menu' ? 'true' : 'false');
  if (name === 'menu') {
    // Only Store and Blog belong in the universal first-party content group.
    // Home and settings are separate utilities, not additional Store/Blog apps.
    const links = textNode('nav', undefined, 'holo-menu-links');
    links.setAttribute('aria-label', '1AGE Store and Blog');
    for (const [name,href] of [['Store','https://1age.store/'],['Blog','https://1age.blog/']]) {
      const anchor = textNode('a', name, 'holo-menu-link');
      anchor.href = href; anchor.rel = 'noopener noreferrer';
      links.append(anchor);
    }
    content.append(links);
    const utilities = textNode('div', undefined, 'holo-menu-utilities');
    const settings = textNode('button', 'Cash settings', 'holo-menu-utility');
    settings.type='button'; settings.addEventListener('click',()=>renderPanel('about'));
    const home = textNode('a','Back to 1AGE.com','holo-menu-utility');
    home.href='https://1age.com/'; home.rel='noopener noreferrer';
    utilities.append(settings,home);
    content.append(utilities);
    appendIdentityAction();
  } else if (name === 'about') {
    content.append(paragraph('1AGE Cash is an internal account credit for eligible experiences inside 1AGE. A wallet and blockchain address are not required.'));
    content.append(paragraph('It is separate from the $1AGE cryptocurrency and from 1AGE Exchange. Cash is not a deposit, investment, or redeemable currency. Internal transfers, when enabled, are sandbox-only.'));
  } else if (name === 'balance') {
    content.append(textNode('div', state.connected ? amount(Math.max(0, state.account.balance_minor)) + ' Cash' : '—', 'panel-value'));
    content.append(state.connected ? paragraph('Your balance is maintained by the secure server. Your transaction history is available in Activity.') : note('Sign in with your 1AGE account to see your server-maintained balance.'));
    if (state.account?.suspended) content.append(note('Spending and new credits are temporarily restricted pending review.'));
    appendIdentityAction();
    appendRefresh();
    if(state.account?.preview_claim_enabled && !state.account.preview_claimed && !state.account.suspended) {
      const claim=textNode('button','Claim 10 test Cash','panel-action');
      claim.type='button';
      claim.addEventListener('click',async()=>{
        if(state.busy||!state.account?.preview_claim_enabled||state.account.preview_claimed)return;
        state.busy=true;claim.disabled=true;
        const scope=state.account.checkout_scope;
        try {
          const result=await api('preview-claim',{});
          if(result.sandbox!==true||typeof result.claimed!=='boolean')throw Error('Unexpected preview claim response');
          await loadAccount();
          if(dialog.open&&activePanel==='balance'&&state.account?.checkout_scope===scope){
            renderPanel('balance');content.prepend(note(result.claimed?'10 test Cash credited. No monetary value.':'Preview credits already claimed.'));
          }
        }catch(error){if(claim.isConnected)content.append(note(error.message));}
        finally{state.busy=false;claim.disabled=false;}
      });
      content.append(paragraph('One-time sandbox allocation. No payment or wallet needed. No monetary value.'),claim);
    }
    appendSandboxTransfers();
  } else if(name==='send'||name==='receive'){
    if(!state.connected)appendIdentityAction();
    else appendSandboxTransfers(name);
  } else if (name === 'add') {
    content.append(paragraph('$1.00 USD buys 1.00 1AC for use inside 1AGE. No withdrawals or guaranteed redemption. Separate from $1AGE and experimental Devnet tokens.'));
    content.append(paragraph('Staging only. Test credits have no monetary value and are not bank deposits or insured. Estimates expire automatically. No charge, cancellation or refund is required. Cash stores your account ID, estimates and ledger activity. Share receive codes only with people you trust.'));
    content.append(note('SOL and native Solana USDC · Estimates only. No live payments. No Cash fee. Wallet network fees are extra.'));
    if(state.connected&&!state.account.suspended)showQuote();
    content.append(paragraph('Choose a one-time amount. Payment processing and credit issuance must be verified by the server.'));
    if (entryNotice) content.append(note(entryNotice));
    if (!state.connected) appendIdentityAction();
    const options = [500, 1000, 2000];
    // Store only a noncredential request ID and amount in this tab. The
    // server scopes it to the signed-in account; no tokens are persisted.
    const scope = state.account?.checkout_scope;
    const storageKey = typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope)
      ? 'oneage.cash.checkout.' + scope : null;
    let pending = null, storageReady = false;
    if (storageKey) {
      try {
        const saved = sessionStorage.getItem(storageKey);
        if (saved) {
          pending = JSON.parse(saved);
          if (!options.includes(pending?.amount_cents) ||
              !/^[a-f0-9-]{36}$/i.test(pending?.request_key || ''))
            throw Error('Invalid saved checkout');
        }
        storageReady = true;
      } catch { content.append(note('Checkout recovery storage is unavailable. Payment is disabled in this tab.')); }
    }
    if (pending) content.append(note('Resume your existing test checkout before choosing another amount.'));
    for (const cents of options) {
      const button = textNode('button', (pending?.amount_cents === cents ? 'Resume test $' : 'Test $') + amount(cents) + ' · ' + amount(cents) + ' Cash', 'panel-action');
      button.style.margin = '0 8px 8px 0';
      button.disabled = !state.connected || !state.checkoutEnabled || !storageReady ||
        !!state.account?.suspended || (!!pending && pending.amount_cents !== cents);
      button.addEventListener('click', async () => {
        if (state.busy || !state.checkoutEnabled || state.account?.checkout_scope !== scope) return;
        state.busy = true;
        button.disabled = true;
        try {
          const saved = sessionStorage.getItem(storageKey);
          const request = saved ? JSON.parse(saved) : {amount_cents:cents,request_key:crypto.randomUUID()};
          if (request.amount_cents !== cents) throw Error('Resume the original checkout amount first.');
          sessionStorage.setItem(storageKey, JSON.stringify(request));
          const result = await api('checkout', request);
          if (state.account?.checkout_scope !== scope) throw Error('Account changed. Resume checkout after signing in again.');
          if (result.test_mode !== true) throw Error('Unexpected checkout mode');
          if (['paid','partially_refunded','refunded','expired'].includes(result.state)) {
            sessionStorage.removeItem(storageKey);
            entryNotice = '';
            await loadAccount();
            if (dialog.open && activePanel === 'add') renderPanel('add');
            if (dialog.open && activePanel === 'add') content.prepend(note(result.state === 'expired' ? 'The previous checkout expired. Choose an amount to start again.' : 'The original payment has been recorded. Your server balance has been refreshed.'));
          } else if (result.state === 'processing') {
            if (dialog.open && activePanel === 'add') {
              renderPanel('add');
              content.prepend(note('Payment is awaiting server verification. Resume this checkout to check again.'));
            }
          } else {
            const target = new URL(result.url);
            if (target.protocol !== 'https:' || target.hostname !== 'checkout.stripe.com') throw Error('Unexpected checkout destination');
            window.location.assign(target.href);
            return;
          }
        } catch (error) {
          if (dialog.open && activePanel === 'add') {
            renderPanel('add');
            content.prepend(note(error.message));
          }
        } finally {
          state.busy = false;
          if (button.isConnected) button.disabled = false;
        }
      });
      content.append(button);
    }
    content.append(note(state.checkoutEnabled && state.connected ? 'Stripe sandbox only. No real cards or charges. Test credits cannot be spent as real value.' : 'Payment setup is not enabled on this site. The 3D interface is ready; secure account hosting, Stripe payment review, and webhooks must be completed first.'));
  } else if (name === 'activity') {
    if (!state.account) {
      content.append(note('Sign in to a secure Cash account to see actual transactions. No sample transactions are displayed as real.'));
      appendIdentityAction();
    }
    else if (!state.account.transactions.length) content.append(paragraph('No transactions yet.'));
    else {
      const list = textNode('ul', undefined, 'panel-list');
      for (const event of state.account.transactions.slice(0, 20)) {
        const line = textNode('li');
        const detail = textNode('span', String(event.reason || event.kind || 'Cash activity')+' · '+event.status+' · '+event.receipt);
        const date = new Date(event.created_at);
        if (event.created_at && Number.isFinite(date.getTime())) {
          const stamp = textNode('time', date.toLocaleString(), 'cash-activity-time');
          stamp.dateTime = date.toISOString();
          detail.append(stamp);
        }
        line.append(detail);
        line.append(textNode('strong', (event.delta_minor > 0 ? '+' : '') + amount(event.delta_minor)));
        list.append(line);
      }
      content.append(list);
    }
    appendRefresh();
  } else if (name === 'use') {
    content.append(paragraph('Redeem Cash for eligible first-party items. Prices and available items are controlled by the secure 1AGE Cash service, never by this page.'));
    const items = textNode('section', undefined, 'cash-redemption-list');
    items.setAttribute('aria-live', 'polite');
    content.append(items);
    if (!state.connected) {
      items.append(note('A secure 1AGE account is required.'));
      appendIdentityAction();
    } else if (!state.redemptionEnabled) {
      items.append(note('Cash purchases are not enabled. There are no live items available to redeem.'));
    } else {
      items.append(paragraph('Loading approved items…'));
      // Only the authenticated server can issue a Cash entitlement. This never
      // changes the displayed balance optimistically or fabricates delivery.
      loadRedeemableItems(items);
    }
  }
  if (!dialog.open) dialog.showModal();
}

async function loadRedeemableItems(region) {
  try {
    const response = await api('catalog');
    if (!region.isConnected || state.selected !== 'use' || !dialog.open) return;
    region.replaceChildren();
    if (!response.redemption_enabled || !Array.isArray(response.items) || !response.items.length) {
      region.append(note('No approved Cash items are currently available.'));
      return;
    }
    for (const item of response.items) {
      if (!item || typeof item.sku !== 'string' || typeof item.name !== 'string' ||
          !Number.isSafeInteger(item.price_minor) || item.price_minor <= 0) continue;
      const row = textNode('div', undefined, 'cash-redemption-item');
      row.append(textNode('strong', item.name));
      row.append(paragraph(item.app + ' · ' + amount(item.price_minor) + ' Cash · One per account'));
      const button = textNode('button', 'Review redemption', 'panel-action');
      button.type = 'button';
      button.disabled = !!state.account?.suspended;
      let confirmed = false;
      button.addEventListener('click', async () => {
        if (state.busy || !state.connected || !!state.account?.suspended) return;
        if (!confirmed) {
          confirmed = true;
          button.textContent = 'Confirm: spend ' + amount(item.price_minor) + ' Cash';
          return;
        }
        state.busy = true;
        button.disabled = true;
        try {
          const result = await api('redeem', {sku:item.sku,request_key:crypto.randomUUID()});
          await loadAccount();
          row.replaceChildren(note(result.replayed
            ? 'This Cash purchase was already recorded.'
            : 'Cash debited and entitlement recorded. Its availability inside the app must be verified separately.'));
        } catch (error) {
          row.prepend(note(error.message));
          confirmed = false;
          button.textContent = 'Review redemption';
          button.disabled = false;
        } finally { state.busy = false; }
      });
      row.append(button);
      region.append(row);
    }
  } catch {
    if (region.isConnected) region.replaceChildren(note('The approved Cash catalog is not available from the secure server.'));
  }
}

panelButtons.forEach(button => button.addEventListener('click',()=>activate(button.dataset.panelStation)));
hologramMenu?.addEventListener('click', () => renderPanel('menu'));
const closePanel = document.querySelector('#close-panel');
if (accountOnly) {
  closePanel.textContent = '3D Cash';
  bindCash(closePanel,location.origin,station=>{
    history.replaceState(null,'','/?view=account&station='+station);
    activate(station);
  });
  closePanel.setAttribute('aria-label','Enter 3D Cash or hold for shortcuts');
  dialog.addEventListener('cancel',event=>event.preventDefault());
}
closePanel.addEventListener('click', () => {
  if (accountOnly) location.assign(location.pathname);
  else dialog.close();
});
walletTrigger?.addEventListener('click', () => {
  if (!stationDialog.open) stationDialog.showModal();
});
document.querySelector('#close-stations')?.addEventListener('click', () => stationDialog.close());
stationDialog?.addEventListener('close', () => {
  if (!dialog.open) walletTrigger.focus({preventScroll:true});
});
actions.forEach(button => button.addEventListener('click', () => {
  stationDialog?.close();
  walletTrigger?.focus({preventScroll:true});
  activate(button.dataset.action);
}));
dialog.addEventListener('close', () => {
  hologramMenu?.setAttribute('aria-expanded','false');
  if (accountOnly) { activate(state.selected); return; }
  panelTrigger?.focus({preventScroll:true});
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && dialog.open) { if (!accountOnly) dialog.close(); }
  else if (!dialog.open && !event.target.matches('input,textarea,button,a')) {
    if (event.key === 'ArrowLeft' && stationDialog?.open) selectOffset(-1);
    else if (event.key === 'ArrowRight' && stationDialog?.open) selectOffset(1);
    else if ((event.key === 'Enter' || event.key === ' ') && stationDialog?.open) {
      event.preventDefault(); stationDialog.close(); walletTrigger.focus({preventScroll:true}); activate(state.selected);
    }
  }
});
function selectOffset(delta) {
  const index = tabs.indexOf(state.selected);
  activate(tabs[(index + delta + tabs.length) % tabs.length], false);
}

if(accountOnly){document.body.classList.remove('cash-loading');activate(initialStation,true);}
else {
  bindCash(walletTrigger,location.origin,station=>activate(station));
  launch(document.querySelector('#oneage-world'),()=>activate(initialStation,entryParams.has('station')));
}
async function syncIdentity() {
  // Invalidate an in-flight balance request immediately when identity changes.
  ++accountRevision;
  state.account = null; state.connected = false; state.checkoutEnabled = false; state.redemptionEnabled = false;
  label.textContent = '—'; caption.textContent = 'Sign in required for your balance';
  status.classList.remove('connected'); status.textContent = 'Secure account not connected';
  if (dialog.open) renderPanel(activePanel);
  await loadAccount();
  if (dialog.open) renderPanel(activePanel);
}
window.addEventListener('oneage:identity-ready',()=>{void syncIdentity();});
initializeIdentity().then(adapter=>{
  if(accountOnly&&!checkoutReturn&&!location.hash)history.replaceState(null,'','/?view=account&station='+state.selected);
  authState=adapter?'ready':'unavailable';if(dialog.open)renderPanel(activePanel);}).catch(()=>{authState='unavailable';void syncIdentity();});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible' && window.OneAgeIdentity?.signedIn())void syncIdentity();});

function showQuote(){
  const units=textNode('select'), asset=textNode('select'), output=paragraph('');
  units.setAttribute('aria-label','Cash purchase amount');
  asset.setAttribute('aria-label','Payment asset');
  for(const n of [1,5,10,25,100])units.add(new Option(n+'.00 1AC · $'+n+'.00',String(n*100)));
  for(const symbol of ['SOL','USDC'])asset.add(new Option(symbol,symbol));
  const button=textNode('button','Get estimate','panel-action');
  output.setAttribute('role','status');
  content.append(units,asset,button,output);
  let revision=0;
  units.onchange=asset.onchange=()=>{revision++;output.textContent='';};
  async function quote(create){
    const current=++revision;
    button.disabled=true;
    try{
      const result=await api('estimate',create?{asset:asset.value,cents:Number(units.value),request_id:crypto.randomUUID()}:undefined);
      if(!result.id||current!==revision||!output.isConnected)return;
      units.value=String(result.cents);asset.value=result.asset;
      const end=new Date(result.expires_at);
      const update=()=>{
        if(!output.isConnected||current!==revision)return;
        output.textContent=result.amount+' '+result.asset+' · '+(end>Date.now()?'Estimate locked until '+end.toLocaleTimeString():'Estimate expired')+' · No payment requested';
        if(end>Date.now())setTimeout(update,1000);
      };
      update();
    }catch{if(current===revision)output.textContent='Estimate unavailable. Try again later.';}
    finally{button.disabled=false;}
  }
  button.onclick=()=>quote(true);
  quote(false);
}
