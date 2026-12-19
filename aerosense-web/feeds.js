// If the hosting network cannot reach Open-Meteo, fetch the same public
// grid data from the visitor's browser. No location or identity is requested.
const saved=new Map();
async function hourly(url){
  for(let attempt=0;attempt<2;attempt++){
    try{
      const r=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6500)});
      if(!r.ok)return null;
      return (await r.json()).hourly;
    }catch{ /* one retry on transport failure */ }
  }
  return null;
}
async function readings(name,entry){
  const [air,met]=await Promise.all([hourly(urls[name].air),hourly(urls[name].met)]);
  const now=entry.hour*hour;
  const input={air:validHours(air,true,now)?air:null,met:validHours(met,false,now)?met:null};
  if(!input.air&&!input.met)return null;
  const {status,weatherStatus}=measurements(name,now,parseHours(input.air,true),parseHours(input.met,false),true);
  const weather=weatherStatus||{...subset(status,Object.keys(model.met)),weather_at:status.weather_at};
  if(weather.weather_at)weather.weather_provider='Open-Meteo (via browser)';
  if(status){
    status.checked_at=stamp(Date.now()+ist);
    status.provider='Open-Meteo · CAMS (via browser)';
    if(status.weather_at)status.weather_provider='Open-Meteo (via browser)';
    if(status.temp!=null&&status.aqi_basis==='multi_pollutant')entry.until=entry.started+300000;
  }
  return {input,status,weather};
}

async function estimate(name,input,entry){
  try{
    const response=await fetch('/api/estimate/'+name,{
      method:'POST',mode:'same-origin',redirect:'error',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(input),signal:AbortSignal.timeout(10000)
    });
    if(response.ok)return await response.json();
    entry.limited=response.status===429;
  }catch{ /* A forecast outage must not disable current AQI alerts. */ }
  entry.until=Math.min(entry.until,Date.now()+60000);
  return null;
}

export async function withLiveReadings(path,original){
  const [route,name]=path.split('/');
  if(!['city','status'].includes(route)||!Object.hasOwn(urls,name))return original;
  const initial=route==='status'?original:original.status;
  if(initial.source==='realtime'&&initial.temp!=null&&initial.aqi_basis==='multi_pollutant')return original;
  const now=Date.now(), currentHour=Math.floor((now+ist)/hour);
  let entry=saved.get(name);
  if(!entry||entry.until<=now||entry.hour!==currentHour){
    entry={hour:currentHour,until:now+60000,started:now};
    entry.feeds=readings(name,entry).catch(()=>null);
    saved.set(name,entry);
  }
  const loaded=await entry.feeds;
  if(!loaded)return original;
  const {input,status,weather}=loaded;
  let current=initial;
  const useBrowserAir=status&&(initial.source!=='realtime'||status.aqi_basis==='multi_pollutant');
  if(useBrowserAir){
    current=status;
    if(!status.weather_at&&initial.weather_at?.includes('T')){
      current={...status,...subset(initial,[...Object.keys(model.met),'weather_at','weather_provider'])};
    }
  }else if(weather.weather_at&&!initial.weather_at?.includes('T')){
    current={...initial,...weather};
  }
  // Comparison cards need no model inference. City views reuse the same
  // per-tab feeds and one pending estimate, never another visitor's data.
  if(route==='status')return current;
  entry.prediction??=estimate(name,input,entry);
  const fresh=await entry.prediction;
  if(fresh){
    if(initial.source==='realtime'&&fresh.status.source!=='realtime')return original;
    if(initial.weather_at?.includes('T')&&!fresh.status.weather_at?.includes('T')&&fresh.status.source!=='realtime')return original;
    return fresh;
  }
  if(!useBrowserAir){
    return {...original,status:current};
  }
  if(original.forecast?.source==='realtime'&&initial.aqi_basis==='multi_pollutant')return original;
  const {hourly:trend,daily}=measurements(name,currentHour*hour,parseHours(input.air,true),parseHours(input.met,false));
  return {status:current,hourly:trend,daily,forecast:null,forecast_limited:!!entry.limited};
}
