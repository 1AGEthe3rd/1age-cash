import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAppClients} from '../app-integration.mjs';
import {createCashClient} from '../../experiences/shared/cash-client.mjs';

const row={app:'page',origin:'https://page.example.test',client_id:'page-test'};
test('app registration accepts explicit origin and excludes deferred apps',()=>{
  assert.deepEqual(parseAppClients(JSON.stringify([row])),[row]);
  for(const bad of [
    {...row,app:'search'}, {...row,app:'store'}, {...row,app:'plus'},
    {...row,origin:'http://page.example.test'}, {...row,origin:'https://page.example.test/path'},
    {...row,origin:'https://page.example.test/'}, {...row,origin:'https://user@page.example.test'}
  ]) assert.throws(()=>parseAppClients(JSON.stringify([bad])));
  assert.throws(()=>parseAppClients(JSON.stringify([row,row])));
  assert.throws(()=>parseAppClients(JSON.stringify([row]),['page-test']));
});
test('client uses one configured origin, bearer token and server-owned price',async()=>{
  const calls=[];
  const client=createCashClient({cashOrigin:'https://cash.example.test',getAccessToken:async()=> 'test-token',
    fetcher:async(url,options)=>{calls.push({url:String(url),options});return new Response(JSON.stringify({sandbox:true}),{headers:{'content-type':'application/json'}})}});
  await client.balance();
  await client.redeem('test_item','00000000-0000-4000-8000-000000000001');
  assert.equal(calls[0].url,'https://cash.example.test/api/cash/apps/me');
  assert.equal(calls[0].options.headers.Authorization,'Bearer test-token');
  assert.equal(calls[0].options.redirect,'error');
  assert.deepEqual(JSON.parse(calls[1].options.body),{sku:'test_item',request_key:'00000000-0000-4000-8000-000000000001'});
  assert.equal(client.lobbyUrl('add'),'https://cash.example.test/?view=account&station=add');
  assert.throws(()=>client.lobbyUrl('https://elsewhere.example'));
  assert.throws(()=>client.redeem('test_item','invalid'));
});
test('client refuses requests without sign-in and non-sandbox responses',async()=>{
  const missing=createCashClient({cashOrigin:'https://cash.example.test',getAccessToken:async()=>null,fetcher:async()=>{throw Error('Must not fetch')}});
  await assert.rejects(missing.balance(),/Sign in/);
  const wrongMode=createCashClient({cashOrigin:'https://cash.example.test',getAccessToken:async()=> 'token',fetcher:async()=>new Response('{"sandbox":false}',{headers:{'content-type':'application/json'}})});
  await assert.rejects(wrongMode.balance(),/Unexpected Cash service mode/);
});
