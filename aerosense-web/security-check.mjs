// Local build checks only. No requests to the live site or weather providers.
import assert from 'node:assert/strict';
import app from './dist/server/index.js';

const origin='https://aerosense-india-4cities.sandipanaich5.chatgpt.site';
const send=(path,options)=>app.fetch(new Request(origin+path,options));
const headers={'Content-Type':'application/json',Origin:origin,'Sec-Fetch-Site':'same-origin'};
const post=(body,extra={})=>send('/api/estimate/Delhi',{
  method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)
});
const home=await send('/');
const nonce=(await home.text()).match(/<script nonce="([a-f0-9]+)"/)?.[1];
assert.ok(nonce?.length===32);
const policy=home.headers.get('Content-Security-Policy');
assert.ok(policy.includes("'nonce-"+nonce+"'"));
assert.ok(policy.includes("frame-ancestors 'none'"));
assert.ok(!policy.match(/script-src [^;]*unsafe/));
assert.ok(!(await (await send('/')).text()).includes(nonce));
assert.equal(home.headers.get('Cache-Control'),'no-store');
assert.ok(!home.headers.has('ETag'));
const feeds=await send('/assets/feeds.js');
const tag=feeds.headers.get('ETag');
assert.ok(tag);
assert.doesNotMatch(await feeds.text(),/encodedForest|model\.starts|const stations=/);
const unchanged=await send('/assets/feeds.js',{headers:{'If-None-Match':tag}});
assert.equal(unchanged.status,304);
assert.equal(await unchanged.text(),'');
assert.equal(unchanged.headers.get('X-Content-Type-Options'),'nosniff');
assert.equal((await send('/assets/dashboard.js',{headers:{'If-None-Match':tag}})).status,200);
for(const [path,status] of [['/assets/dashboard.js',200],['/api/archive/Delhi',200],
                            ['/api/history/Delhi?days=0',422],['/forest.bin',404],['/model.json',404]]){
  const response=await send(path);
  assert.equal(response.status,status);
  assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');
  assert.equal(response.headers.get('X-Frame-Options'),'DENY');
  assert.ok(!response.headers.has('Access-Control-Allow-Origin'));
}
const end=Math.floor((Date.now()+19800000)/3600000)*3600000;
const time=Array.from({length:24},(_,i)=>new Date(end-(23-i)*3600000).toISOString().slice(0,16));
const all=v=>Array(time.length).fill(v);
const air={time,pm2_5:all(30),pm10:all(50),nitrogen_dioxide:all(0),
           sulphur_dioxide:all(0),ozone:all(0),carbon_monoxide:all(0)};
const input={air,met:null};
assert.equal((await post(input,{Origin:'https://example.org'})).status,403);
assert.equal((await post(input,{'Sec-Fetch-Site':'cross-site'})).status,403);
assert.equal((await post(input,{'Content-Type':'text/plain'})).status,415);
assert.equal((await post(' '.repeat(220001))).status,413);
for(const body of [null,{}, {air:null,met:null}, {...input,extra:true},
  {air:{...air,pm10:[]},met:null},{air:{...air,pm2_5:all('30')},met:null},
  {air:{...air,time:all(time[0])},met:null}]){
  assert.equal((await post(body)).status,422);
}
const estimate=await post(input);
assert.equal(estimate.status,200);
assert.equal(estimate.headers.get('Cache-Control'),'no-store');
const result=await estimate.json();
assert.equal(result.input_source,'browser');
assert.equal(result.status.aqi,50);
assert.equal(result.forecast.forecasts.length,7);
globalThis.fetch=async()=>new Response(null,{status:503});
const shared=await (await send('/api/status/Delhi')).json();
assert.equal(shared.source,'historical');
assert.equal((await post(input,{'CF-Connecting-IP':'192.0.2.1'})).status,200);
let blocked;
for(let i=0;i<85;i++){
  const response=await post({}, {'CF-Connecting-IP':'192.0.2.1'});
  if(response.status===429){blocked=response;break}
}
assert.equal(blocked?.headers.get('Retry-After'),'60');
assert.equal((await post(input,{'CF-Connecting-IP':'192.0.2.2'})).status,200);
console.log('Passed security headers, request validation, cache isolation and throttling checks.');
