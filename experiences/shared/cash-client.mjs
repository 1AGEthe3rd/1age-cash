// Shared Cash client for first-party apps. Pass the existing Keycloak
// adapter's in-memory token provider. Never persist or forward tokens.
export function createCashClient({cashOrigin,getAccessToken,fetcher=globalThis.fetch}) {
  const base = new URL(cashOrigin);
  if (base.protocol !== 'https:' || base.origin !== cashOrigin ||
      typeof getAccessToken !== 'function' || typeof fetcher !== 'function')
    throw new TypeError('An exact trusted HTTPS Cash origin and token provider are required.');
  async function request(path,payload) {
    const token=await getAccessToken();
    if(typeof token!=='string'||!token) throw Error('Sign in to 1AGE first.');
    const response=await fetcher(new URL('/api/cash/apps/'+path,base),{
      method:payload===undefined?'GET':'POST',
      headers:{Authorization:'Bearer '+token,...(payload===undefined?{}:{'Content-Type':'application/json'})},
      ...(payload===undefined?{}:{body:JSON.stringify(payload)}),
      cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)
    });
    if(!(response.headers.get('content-type')||'').includes('application/json'))
      throw Error('Cash service unavailable.');
    const result=await response.json();
    if(!response.ok) throw Error(result.error||'Cash request failed.');
    if(result.sandbox!==true) throw Error('Unexpected Cash service mode.');
    return result;
  }
  return Object.freeze({
    balance:()=>request('me'),
    catalog:()=>request('catalog'),
    entitlements:()=>request('entitlements'),
    // Generate and retain a request key for each confirmed purchase.
    // Reuse it if the request times out. Never send a client-selected price.
    redeem:(sku,requestKey)=>{
      if(typeof sku!=='string'||!/^[a-z][a-z0-9_-]{2,63}$/.test(sku)||
         typeof requestKey!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestKey))
        throw new TypeError('Valid SKU and purchase request ID required.');
      return request('redeem',{sku,request_key:requestKey});
    },
    lobbyUrl:(station='balance')=>{
      if(!['balance','add','activity','use'].includes(station)) throw new TypeError('Unknown Cash station.');
      const url=new URL('/',base);
      url.searchParams.set('view','account');url.searchParams.set('station',station);
      return url.href;
    }
  });
}
