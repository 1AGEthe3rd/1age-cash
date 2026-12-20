import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTransfer,attachTransfers} from '../transfers.mjs';
const request={receive_code:'00000000-0000-4000-8000-000000000001',request_id:'00000000-0000-4000-8000-000000000002',amount_minor:100};
test('valid transfer contains only routing code, amount and idempotency key',()=>{
 assert.deepEqual(parseTransfer({...request,sender_id:'attacker'}),{receiveCode:request.receive_code,requestId:request.request_id,amountMinor:100});
});
test('invalid transfers fail closed',()=>{
 for(const body of [null,{}, {...request,amount_minor:0},{...request,amount_minor:-1},{...request,amount_minor:25001},{...request,amount_minor:1.5},{...request,amount_minor:'100'},{...request,receive_code:'@handle'},{...request,request_id:'invalid'}])assert.throws(()=>parseTransfer(body));
});
test('transfer endpoints cannot be enabled outside isolated sandbox',()=>{
 const app={post(){throw Error('unexpected route registration')}};
 assert.doesNotThrow(()=>attachTransfers(app,null,{},{}));
 for(const env of [{NODE_ENV:'production'},{NODE_ENV:'staging',CASH_ENABLE_TEST_CHECKOUT:'true'}])
   assert.throws(()=>attachTransfers(app,null,{...env,CASH_ENABLE_TRANSFERS:'true'},{browserClient:'1age-cash'}),/isolated staging/);
 assert.throws(()=>attachTransfers(app,null,{NODE_ENV:'staging',CASH_ENABLE_TRANSFERS:'true'},{browserClient:'wrong-client'}),/isolated staging/);
});
