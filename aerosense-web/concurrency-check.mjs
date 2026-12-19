// Exercise the bundled Worker directly. Never make live network requests.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import app from './dist/server/index.js';

const origin='https://aerosense-india-4cities.sandipanaich5.chatgpt.site';
const {cities,air,met}=JSON.parse(readFileSync('model.json','utf8'));
const names=Object.keys(cities);
const start=Date.UTC(2026,4,8,10);
let now=start, calls=0, offline=false;
Date.now=()=>now;
function columns(fields,index){
  const isAir=fields===air;
  const length=isAir?864:384;
  const zero=Math.floor((now+19800000)/86400000)-(isAir?31:8);
  const time=Array.from({length},(_,i)=>new Date(zero*86400000+i*3600000).toISOString().slice(0,16));
  const values={pm25:30+index,pm10:50+index,temp:22+index,rh:51,bp:995,ws:3};
  return {time,...Object.fromEntries(Object.entries(fields).map(([k,v])=>[v,Array(length).fill(values[k]??0)]))};
}
globalThis.fetch=async resource=>{
  calls++;
  const url=new URL(resource);
  const index=Object.values(cities).findIndex(([lat])=>lat===Number(url.searchParams.get('latitude')));
  assert.ok(index>=0);
  await sleep(40);
  const fields=url.hostname==='api.open-meteo.com'?met:air;
  return Response.json({hourly:offline?null:columns(fields,index)});
};
const send=(path,opts)=>app.fetch(new Request(origin+'/api/'+path,opts));
const user=i=>'192.0.2.'+(i+1);
const city=i=>names[i%4];
async function batch(label,count,operation){
  const startTime=performance.now(),first=calls;
  const times=[],codes={};
  await Promise.all(Array.from({length:count},async(_,i)=>{
    const begin=performance.now();
    const response=await operation(i);
    codes[response.status]=(codes[response.status]||0)+1;
    const result=await response.json();
    if(response.ok){
      const s=result.status||result;
      assert.equal(s.city,city(i));
      if(result.forecast)assert.equal(result.forecast.forecasts.length,7);
      if(result.input_source==='browser')assert.equal(s.pm25,30+i);
      else if(offline)assert.equal(s.source,'historical');
      else {assert.equal(s.source,'realtime');assert.equal(s.temp,22+i%4)}
    }
    times.push(performance.now()-begin);
  }));
  times.sort((a,b)=>a-b);
  const stats={codes,providerCalls:calls-first,p95ms:Math.ceil(times[Math.ceil(.95*count)-1]),elapsedMs:Math.ceil(performance.now()-startTime)};
  console.log(label,JSON.stringify(stats));
  return stats;
}
const view=i=>send('city/'+city(i));
const cold=await batch('100 simultaneous city loads',100,view);
const warm=await batch('100 simultaneous four-city comparisons',400,i=>send('status/'+city(i)));
now+=3600000;
const rollover=await batch('100 simultaneous hourly updates',100,view);
now+=3600000;
offline=true;
const outage=await batch('100 simultaneous provider outages',100,view);
const payloads=Array.from({length:100},(_,i)=>JSON.stringify({air:columns(air,i),met:columns(met,i%4)}));
function estimate(i,client){
  return send('estimate/'+city(i),{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
    'CF-Connecting-IP':user(client)},body:payloads[i]});
}
const distinct=await batch('100 independent browser estimates',100,i=>estimate(i,i));
now+=60000;
const shared=await batch('100 estimates from one IP',100,i=>estimate(i,0));
if(!process.argv.includes('--baseline')){
  for(const result of [cold,rollover,outage]){assert.equal(result.codes[200],100);assert.equal(result.providerCalls,8)}
  assert.equal(warm.codes[200],400);assert.equal(warm.providerCalls,0);
  assert.equal(distinct.codes[200],100);
  assert.equal(shared.codes[200],40);assert.equal(shared.codes[429],60);

  // Each browser has a separate module cache, even on the same Wi-Fi.
  now+=60000;
  offline=false;
  const source=await (await app.fetch(new Request(origin+'/assets/feeds.js'))).text();
  const script='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
  const clients=await Promise.all(Array.from({length:100},(_,i)=>import(script+'#'+i)));
  const upstream=globalThis.fetch;
  let posts=0;
  globalThis.fetch=async(url,init)=>{
    if(!url.startsWith('/'))return upstream(url,init);
    posts++;
    return app.fetch(new Request(origin+url,{...init,headers:{...init.headers,Origin:origin,'CF-Connecting-IP':user(0)}}));
  };
  const archive=await (await send('archive/Delhi')).json();
  const results=await Promise.all(clients.map(client=>client.withLiveReadings('city/Delhi',archive)));
  const limited=results.filter(r=>r.forecast_limited);
  assert.equal(posts,100);
  assert.equal(limited.length,60);
  assert.equal(results.filter(r=>r.forecast?.forecasts.length===7).length,40);
  for(const r of results){
    assert.equal(r.status.source,'realtime');
    assert.equal(r.status.aqi,results[0].status.aqi);
    assert.equal(r.status.temp,results[0].status.temp);
    assert.equal(r.hourly.length,24);
  }
  const other=await (await send('archive/Jalore')).json();
  const comparison=await clients[0].withLiveReadings('status/Jalore',other.status);
  assert.equal(comparison.city,'Jalore');
  assert.equal(comparison.source,'realtime');
  assert.equal(posts,100);
  now+=76000;
  const retry=await clients[results.indexOf(limited[0])].withLiveReadings('city/Delhi',archive);
  assert.equal(retry.forecast.forecasts.length,7);
  console.log('Shared IP: 100 current readings, 40 forecasts, 60 deferred. Comparison and retry passed.');
}
