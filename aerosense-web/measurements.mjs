// Included in both bundles so the browser can still calculate current
// readings and alerts when a shared network hits the forecast limit.
const hour = 3600000, day = 24*hour, ist = 5.5*hour;
const dateKey = t => new Date(t).toISOString().slice(0,10);
const stamp = t => new Date(t).toISOString().slice(0,19)+'+05:30';
const average = vs => vs.reduce((sum,x)=>sum+x,0)/vs.length;
const category = aqi => model.bands[[50,100,200,300,400].filter(v=>aqi>v).length];
const round = n => n-Math.floor(n)===0.5 ? Math.floor(n/2+0.5)*2 : Math.round(n);
const subset = (obj,keys) => Object.fromEntries(keys.map(k=>[k,obj[k]??null]));
function subIndex(key,v){
  const limits=model.limits[key], tops=[50,100,200,300,400,500];
  let lower=0,score=0;
  for(const [i,upper] of [...limits,2*limits[4]-limits[3]].entries()){
    if(v<=upper)return round(score+(v-lower)*(tops[i]-score)/(upper-lower));
    lower=upper;score=tops[i];
  }
  return 500;
}
const window24=(series,end)=>Array.from({length:24},(_,i)=>series.get(end-i*hour));
function airWindow(series,end){
  const rows=window24(series,end), result={}, indices={};
  for(const key in model.limits){
    const short=['o3','co'].includes(key);
    const vs=rows.slice(0,short?8:24).map(r=>r?.[key]).filter(Number.isFinite);
    result[key]=vs.length>=(short?8:16)?average(vs):null;
    if(result[key]!=null)indices[key]=subIndex(key,result[key]);
  }
  const order=Object.keys(indices).sort((a,b)=>indices[b]-indices[a]);
  if(order.length>=3 && ('pm25' in indices||'pm10' in indices)){
    return {...result,pollutant:order[0],aqi:indices[order[0]],aqi_basis:'multi_pollutant'};
  }
  const pm25=result.pm25??rows[0]?.pm25;
  return pm25==null ? null : {...result,pm25,pollutant:null,aqi:subIndex('pm25',pm25),aqi_basis:'pm25_only'};
}
function parseHours(columns,air){
  const names=air?model.air:model.met;
  const series=new Map();
  if(!Array.isArray(columns?.time)||columns.time.length>1000)return series;
  columns.time.forEach((time,i)=>{
    if(typeof time!=='string'||time.length>32)return;
    const row={};
    for(const [k,name] of Object.entries(names)){
      const v=columns[name]?.[i];
      row[k]=Number.isFinite(v)&&Math.abs(v)<1e8&&(v>=0||['temp','feels'].includes(k)) ? (k==='co'?v/1000:v) : null;
    }
    series.set(Date.parse(time.slice(0,13)+':00Z'),row);
  });
  return series;
}
function latest(series,t,keys){
  return [t,t-hour,t-2*hour].find(time=>keys.some(k=>series.get(time)?.[k]!=null));
}
const point=(row,time)=>({...subset(row||{},targets),time,aqi:row?.aqi_basis==='pm25_only'?null:row?.aqi??null});
const ranges={
  temp:[-100,75],feels:[-130,110],ws:[0,200],wd:[0,360],rh:[0,100],
  bp:[100,1200],sr:[0,2000],rain:[0,1000],code:[0,99],daylight:[0,1]
};
function validHours(columns,air,now){
  if(columns===null)return true;
  const names=air?model.air:model.met;
  const times=columns?.time;
  if(!Array.isArray(times)||!times.length||times.length>(air?864:384))return false;
  if(Object.keys(columns).length!==Object.keys(names).length+1)return false;
  let last;
  for(const value of times){
    if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:00$/.test(value))return false;
    const time=Date.parse(value+'Z');
    if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,16)!==value||
       time<now-(air?33:10)*day||time>now+9*day||(last!=null&&time!==last+hour))return false;
    last=time;
  }
  for(const [key,field] of Object.entries(names)){
    const values=columns[field], [min,max]=ranges[key]??[0,1000000];
    if(!Array.isArray(values)||values.length!==times.length)return false;
    for(const v of values){
      if(v===null)continue;
      if(!Number.isFinite(v)||v<min||v>max)return false;
      if((key==='code'||key==='daylight')&&!Number.isInteger(v))return false;
    }
  }
  return true;
}
function measurements(city,now,air,met,summaryOnly=false){
  const end=latest(air,now,['pm25','pm10']), time=latest(met,now,['temp','ws','rh']);
  const weatherStatus={...subset(met.get(time)||{},Object.keys(model.met)),weather_at:time?stamp(time):null,
    weather_provider:time?'Open-Meteo':null};
  const index=end?airWindow(air,end):null;
  if(!index)return {weatherStatus};
  const status={...weatherStatus,...air.get(end),...subset(index,['aqi','pollutant','aqi_basis']),
    city,category:category(index.aqi),source:'realtime',provider:'Open-Meteo · CAMS',observed_at:stamp(end)};
  if(summaryOnly)return {status};
  const hourly=[],daily=[],inputs=[];
  for(let i=23;i>=0;i--){
    const t=end-i*hour, result=airWindow(air,t);
    hourly.push(point({...air.get(t),aqi:result?.aqi,aqi_basis:result?.aqi_basis},stamp(t)));
  }
  for(let i=29;i>=0;i--){
    const t=end-i*day, window=airWindow(air,t),date=dateKey(t);
    daily.push(point(window,date));
    if(i<7&&window?.aqi_basis==='multi_pollutant')inputs.push({...window,date});
  }
  return {status,hourly,daily,inputs,end};
}
