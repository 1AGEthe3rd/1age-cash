const issuer='https://keycloak-staging-d1de8d8c.up.railway.app/realms/1age';
export const pageAuth={
  AUTH_ISSUER:issuer,
  AUTH_JWKS_URL:issuer+'/protocol/openid-connect/certs',
  AUTH_BROWSER_CLIENT_ID:'1age-cash'
};
export function productionConfig(env){
  if(env.NODE_ENV!=='production'||env.RAILWAY_ENVIRONMENT_NAME!=='production'||
     env.RAILWAY_ENVIRONMENT_ID!=='9582e906-a7bf-4009-9cb6-68a28fd0caa2'||
     env.RAILWAY_SERVICE_ID!=='589686cb-2d66-4d3b-a8da-ffbcac881980')
    throw Error('Expected production Cash service');
  let db;
  try{db=new URL(env.DATABASE_URL);}catch{throw Error('Missing production database');}
  if(!['postgres:','postgresql:'].includes(db.protocol)||db.hostname!=='postgres-g1i9.railway.internal'||
      db.search||db.hash||!db.password||!db.username||db.pathname.length<2||db.port&&db.port!=='5432')
    throw Error('Expected private production database reference');
  if(Object.keys(env).some(k=>k.startsWith('CASH_ENABLE_')&&env[k]!=='false')||
     env.STRIPE_SECRET_KEY||env.STRIPE_WEBHOOK_SECRET||env.CASH_PILOT_AUTHORIZATION||
     env.CASH_PAYMENT_NETWORK&&env.CASH_PAYMENT_NETWORK!=='mainnet-beta')
    throw Error('Production payment lock required');
  for(const [key,value] of Object.entries(pageAuth))
    if(env[key]!==undefined&&env[key]!==value)throw Error('Unexpected Page identity provider');
  if(!env.AUTH_AUDIENCE||['account','1age-page','1age-cash'].includes(env.AUTH_AUDIENCE))
    throw Error('Dedicated Cash API audience required');
  return {...pageAuth,AUTH_AUDIENCE:env.AUTH_AUDIENCE};
}
