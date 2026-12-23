import test from 'node:test';
import assert from 'node:assert/strict';
import {reserve,approved} from '../founder-payment.mjs';

test('founder reservation uses exactly one USDC for 100 Cash minor units', async()=>{
  const calls=[];
  const order={id:'test',cents:100,asset:'USDC',units:'1000000',state:'pending'};
  const db={query:async(sql,args)=>{calls.push({sql,args});return {rows:[order]};}};
  assert.equal(await reserve(db,'owner','request','1'),order);
  assert.equal(calls[0].args[4],'1');
  assert.equal(String(calls[0].args[5]),'1000000');
  assert.match(calls[0].sql,/100,'USDC'/);
});
test('non-parity prices cannot reserve or write orders',async()=>{
  const db={query:async()=>assert.fail('unexpected database write')};
  for(const price of ['0.99','1.01','0','2']) await assert.rejects(reserve(db,'owner','request',price));
});
test('founder pilot fails closed without explicit approvals',()=>{
  assert.equal(approved({},'owner'),false);
});
