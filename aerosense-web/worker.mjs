// Server-only inference and data adapters for the deployed version of AeroSense.
const {cities,targets,weather,gases} = model;
const publicOrigin='https://aerosense-india-4cities.sandipanaich5.chatgpt.site';
const securityHeaders={
  'Strict-Transport-Security':'max-age=31536000',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Cross-Origin-Opener-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

function protect(response,nonce){
  for(const [key,value] of Object.entries(securityHeaders))response.headers.set(key,value);
  if(nonce){
    // The host also injects a challenge script using the per-response nonce.
    response.headers.set('Content-Security-Policy',[
      "default-src 'none'", "base-uri 'none'", "object-src 'none'", "form-action 'none'",
      "frame-ancestors 'none'", "frame-src 'self'", "img-src 'self'",
      "script-src 'self' 'nonce-"+nonce+"'", "script-src-attr 'none'",
      "style-src 'self'", "style-src-attr 'unsafe-inline'",
      "connect-src 'self' https://api.open-meteo.com https://air-quality-api.open-meteo.com"
    ].join('; '));
  }
  return response;
}

// Per-isolate work budgets, reset each minute. Never use caller-provided
// X-Forwarded-For as identity or persist client addresses in logs or storage.
let minute=-1, calculations=0, providerLoads=0;
const clients=new Map();
function allowWork(request,calculation){
  const now=Math.floor(Date.now()/60000);
  if(now!==minute){
    minute=now;
    calculations=providerLoads=0;
    clients.clear();
  }
  if(!calculation)return ++providerLoads<=40;
  if(calculations>=600)return false;
  const client=request.headers.get('CF-Connecting-IP');
  if(client){
    const n=clients.get(client)||0;
    if(n>=40)return false;
    clients.set(client,n+1);
  }
  calculations++;
  return true;
}
function busy(){
  return Response.json({detail:'Please retry shortly'},{status:429,headers:{'Retry-After':'60','Cache-Control':'no-store'}});
}

function features(city,history){
  const now=history.at(-1), tomorrow=new Date(Date.parse(now.date)+day);
  const season = 2*Math.PI*(1+(tomorrow-Date.UTC(tomorrow.getUTCFullYear(),0,1))/day)/365.25;
  const bearing = now.wd==null ? NaN : now.wd*Math.PI/180;
  const row = {...now,wind_east:Math.sin(bearing),wind_north:Math.cos(bearing),
    year_sin:Math.sin(season),year_cos:Math.cos(season),weekend:+[0,6].includes(tomorrow.getUTCDay()),
    pm_ratio:now.pm10 && now.pm25!=null ? now.pm25/now.pm10 : null};
  for(const name in cities)row['city_'+name]=+(city===name);
  const recent = new Map(history.map(r=>[r.date,r]));
  const days = Array.from({length:7},(_,i)=>recent.get(dateKey(Date.parse(now.date)-i*day)));
  for(const key of [...targets,'temp','ws','rh']){
    const seq = days.map(r=>r?.[key]);
    const vals = seq.filter(Number.isFinite), three=seq.slice(0,3).filter(Number.isFinite);
    const offset = targets.includes(key) ? seq[0] : 0;
    row[key+'_prev'] = seq[1]==null ? null : seq[1]-offset;
    row[key+'_change'] = seq[0]==null || seq[1]==null ? null : seq[0]-seq[1];
    row[key+'_mean3'] = three.length ? average(three)-offset : null;
    if(targets.includes(key)){
      const mean=average(vals);
      row[key+'_lag2'] = seq[2]==null ? null : seq[2]-offset;
      row[key+'_mean7'] = mean-offset;
      row[key+'_std7'] = Math.sqrt(average(vals.map(v=>(v-mean)**2)));
    }
  }
  const x=model.features.map(k=>row[k]);
  return Float32Array.from([...x.map((v,i)=>Number.isFinite(v)?v:model.medians[i]),
    ...model.missing.map(i=>+!Number.isFinite(x[i]))]);
}

let forest;
function changes(inputs){
  if(!forest){
    const bytes=atob(encodedForest), array=new Uint8Array(bytes.length);
    for(let i=0;i<bytes.length;i++) array[i]=bytes.charCodeAt(i);
    forest=new DataView(array.buffer);
  }
  const sums=[0,0,0];
  for(let pos of model.starts){
    while(forest.getUint8(pos)!==255){
      pos=inputs[forest.getUint8(pos)]<=forest.getFloat64(pos+5,true) ? pos+13 : forest.getUint32(pos+1,true);
    }
    for(let i=0;i<3;i++) sums[i]+=forest.getFloat64(pos+1+i*8,true);
  }
  return sums.map((v,i)=>model.weight*(model.center[i]+v/model.starts.length*model.scale[i]));
}

function forecast(city,status,inputs,outlook){
  if(status.aqi_basis==='pm25_only'||targets.some(k=>inputs.at(-1)?.[k]==null))return null;
  const history=inputs.slice(-7), forecasts=[];
  for(let i=0;i<7;i++){
    const now=history.at(-1), date=dateKey(Date.parse(now.date)+day);
    const delta=changes(features(city,history)), met=outlook[date]||{};
    const next={date};
    targets.forEach((k,j)=>next[k]=Math.max(0,now[k]+delta[j]));
    next.aqi=Math.min(500,next.aqi);
    next.pm10=Math.max(next.pm25,next.pm10);
    for(const key of [...weather,...gases])next[key]=met[key]??now[key]??null;
    history.push(next);
    const aqi=round(next.aqi);
    forecasts.push({date,aqi,category:category(aqi),pm25:round(next.pm25*10)/10,pm10:round(next.pm10*10)/10,
      temp:met.midday_temp??null,...subset(met,['code','rh','ws'])});
  }
  return {forecasts,based_on:status.observed_at,source:status.source,
    weather_forecast:Object.values(outlook).some(r=>r.temp!=null)};
}

function metWindow(series,end){
  const rows=window24(series,end), result={};
  for(const key of weather){
    const vs=rows.map(r=>r?.[key]).filter(Number.isFinite);
    if(!vs.length)continue;
    if(key==='wd'){
      const angles=vs.map(v=>v*Math.PI/180);
      result.wd=(Math.atan2(average(angles.map(Math.sin)),average(angles.map(Math.cos)))*180/Math.PI+360)%360;
    }else result[key]=average(vs);
  }
  return result;
}

async function download(city,air){
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),4800);
  try{
    const response=await fetch(air?urls[city].air:urls[city].met,{signal:controller.signal,redirect:'error'});
    if(response.ok)return parseHours((await response.json()).hourly,air);
    console.warn('Provider status',response.status);
  }catch(e){
    console.warn('Provider connection failed',e.name);
  }finally{
    clearTimeout(timer);
  }
  return new Map();
}
function historical(city,met={},preview=false){
  const rows=stations[city],last=rows.at(-1);
  const status={...subset(last,[...targets,...weather,...gases]),city,source:'historical',provider:last.station,
    observed_at:last.date,weather_at:last.date,weather_provider:last.station,category:last.aqi_category,
    pollutant:last.dominant_pollutant,aqi_basis:'historical',...(met.weather_at?met:{})};
  return {status,hourly:[],daily:rows.slice(-90).map(r=>point(r,r.date)),
    forecast:preview?null:forecast(city,status,rows.slice(-7),{})};
}

function snapshot(city,now,air,met){
  const {weatherStatus,status,hourly,daily,inputs,end}=measurements(city,now,air,met);
  if(!status)return historical(city,weatherStatus);
  for(const row of inputs)Object.assign(row,metWindow(met,Date.parse(row.date)+end%day));
  const outlook={};
  for(let i=1;i<=7;i++){
    const t=end+i*day, date=dateKey(t), noon=met.get(Date.parse(date+'T12:00Z'));
    outlook[date]={...metWindow(met,t),...subset(airWindow(air,t)||{},gases),code:noon?.code,midday_temp:noon?.temp};
  }
  return {status,hourly,daily,forecast:forecast(city,status,inputs,outlook)};
}

// Share only finished public readings. Workers cannot safely share a live
// fetch/Response between request contexts. Waiters use their own timers.
const cache=new Map();
const refreshing=new Map();
async function refreshCity(city,now,marker){
  try{
    const [air,met]=await Promise.all([download(city,true),download(city,false)]);
    const data=snapshot(city,now,air,met);
    const s=data.status, finished=Date.now()+ist;
    s.checked_at=stamp(finished);
    const complete=s.source==='realtime'&&s.temp!=null&&s.aqi_basis==='multi_pollutant'&&s.pm10!=null;
    // A delayed response from an older hour must not replace newer readings.
    if(refreshing.get(city)===marker){
      cache.set(city,{hour:now,until:finished+(complete?300000:60000),data,air,met});
    }
    return data;
  }finally{
    if(refreshing.get(city)===marker)refreshing.delete(city);
  }
}
async function current(city,request){
  let delay=20;
  for(let attempt=0;attempt<28;attempt++){
    const time=Date.now()+ist, now=Math.floor(time/hour)*hour;
    const entry=cache.get(city);
    if(entry?.hour===now && entry.until>time)return entry.data;
    const active=refreshing.get(city);
    if(active?.hour!==now || time>=active.deadline){
      if(!allowWork(request,false))return null;
      const marker={hour:now,deadline:time+6000};
      refreshing.set(city,marker);
      return refreshCity(city,now,marker);
    }
    await new Promise(resolve=>setTimeout(resolve,delay));
    delay=Math.min(delay*2,250);
  }
  return null;
}
// Only the requesting browser receives this calculation. Never put visitor
// supplied observations in the shared cache or use them to construct URLs.
async function calculate(request,city){
  const origin=request.headers.get('Origin');
  const site=request.headers.get('Sec-Fetch-Site');
  if(origin!==publicOrigin||(site&&site!=='same-origin'))return json({detail:'Forbidden'},403);
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type')||'')||
     request.headers.has('Content-Encoding'))return json({},415);
  const length=Number(request.headers.get('Content-Length'));
  if(!Number.isSafeInteger(length)||length<0||length>220000||!request.body)return json({},413);
  if(!allowWork(request,true))return busy();
  let body;
  try{
    let size=0;
    const bytes=new Uint8Array(length||220000);
    for await(const chunk of request.body){
      if(size+chunk.byteLength>bytes.length)return json({},413);
      bytes.set(chunk,size);
      size+=chunk.byteLength;
    }
    body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)));
  }catch{return json({},400)}
  const time=Date.now()+ist, now=Math.floor(time/hour)*hour;
  if(!body||typeof body!=='object'||Object.keys(body).length!==2||(!body.air&&!body.met)||
     !validHours(body.air,true,now)||!validHours(body.met,false,now)){
    return json({detail:'Invalid hourly readings'},422);
  }
  const cached=cache.get(city);
  const recent=cached?.hour===now&&cached.until>time?cached:null;
  const air=parseHours(body?.air,true), met=parseHours(body?.met,false);
  const result=snapshot(city,now,air.size?air:recent?.air||air,met.size?met:recent?.met||met);
  result.input_source='browser';
  if(air.size&&result.status.source==='realtime')result.status.provider='Open-Meteo · CAMS (via browser)';
  if(met.size&&result.status.weather_provider==='Open-Meteo')result.status.weather_provider='Open-Meteo (via browser)';
  result.status.checked_at=stamp(time);
  return json(result);
}
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
async function route(request,nonce){
  const url=new URL(request.url),path=url.pathname;
  const calculation=path.match(/^\/api\/estimate\/([A-Za-z]+)$/);
  if(request.method==='POST'&&calculation&&Object.hasOwn(cities,calculation[1])){
    return calculate(request,calculation[1]);
  }
  if(!['GET','HEAD'].includes(request.method))return json({detail:'Method not allowed'},405);
  if(Object.hasOwn(staticFiles,path)){
    const [type,body,etag]=staticFiles[path];
    const headers={'Content-Type':type+'; charset=utf-8','Cache-Control':nonce?'no-store':'no-cache'};
    if(etag){
      headers.ETag=etag;
      if(request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers});
    }
    const document=nonce?body.replace('<script type="module"', '<script nonce="'+nonce+'" type="module"'):body;
    return new Response(request.method==='HEAD'?null:document,{headers});
  }
  if(path==='/api/realtime-status'){
    const active=Object.keys(cities).filter(city=>{
      const entry=cache.get(city);
      return entry?.data.status.source==='realtime' && entry.until>Date.now()+ist;
    });
    return json({available:!!active.length,cities:Object.keys(cities),current:active});
  }
  const parts=path.split('/');
  const [,api,action,city]=parts;
  if(parts.length!==4||api!=='api'||!Object.hasOwn(cities,city))return json({detail:'No data for this city'},404);
  if(action==='archive')return json(historical(city,{},true));
  if(action==='history'){
    const raw=url.searchParams.get('days')??'90', n=Number(raw);
    if(!/^\d+$/.test(raw)||n<1||n>365)return json({detail:'Days must be an integer between 1 and 365'},422);
    const rows=stations[city].slice(-n);
    return json({dates:rows.map(r=>r.date),station:rows.at(-1).station,source:'historical',
      ...Object.fromEntries([...targets,'temp'].map(k=>[k,rows.map(r=>r[k])]))});
  }
  if(!['status','forecast','city'].includes(action))return json({detail:'Not found'},404);
  const data=await current(city,request);
  if(!data)return busy();
  if(action==='forecast'&&!data.forecast)return json({detail:'Insufficient air data for this forecast'},503);
  return json(action==='city'?data:data[action]);
}
export default {async fetch(request){
  try{
    const nonce=new URL(request.url).pathname==='/'?crypto.randomUUID().replaceAll('-',''):null;
    const response=await route(request,nonce);
    return protect(response,response.headers.get('Content-Type')?.startsWith('text/html')?nonce:null);
  }catch(err){
    console.error('Dashboard error',err.name);
    return protect(json({detail:'Internal error'},500));
  }
}};
