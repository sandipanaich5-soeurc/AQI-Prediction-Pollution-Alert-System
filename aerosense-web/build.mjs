import {readFileSync as read, writeFileSync, mkdirSync, copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const text = name => read(name, 'utf8');
const files = {'/': ['text/html',text('index.html')]};
const config=JSON.parse(text('model.json'));
const urls=Object.fromEntries(Object.entries(config.cities).map(([name,[latitude,longitude]])=>{
  const url=(air)=>{
    const endpoint=air?'https://air-quality-api.open-meteo.com/v1/air-quality':'https://api.open-meteo.com/v1/forecast';
    const params=new URLSearchParams({latitude,longitude,timezone:'Asia/Kolkata',
      hourly:Object.values(air?config.air:config.met).join(','), past_days:air?31:8,
      forecast_days:air?5:8,...(air?{domains:'cams_global'}:{wind_speed_unit:'ms'})});
    return endpoint+'?'+params;
  };
  return [name,{air:url(true),met:url(false)}];
}));
const {air,met,limits,bands,targets}=config;
const shared=text('measurements.mjs');
files['/assets/feeds.js']=['text/javascript',[
  'const urls='+JSON.stringify(urls)+';',
  'const model='+JSON.stringify({air,met,limits,bands,targets})+';',
  'const targets=model.targets;',shared,text('feeds.js')
].join('\n')];
for(const file of ['dashboard.js','charts.js','art.js','dashboard.css','wind.svg']){
  const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'image/svg+xml';
  files['/assets/'+file] = [type,text('assets/'+file)];
}
for(const [path,asset] of Object.entries(files)){
  if(path!=='/')asset.push('W/"'+createHash('sha256').update(asset[1]).digest('hex')+'"');
}
const built = [
  'const staticFiles='+JSON.stringify(files)+';',
  'const model='+text('model.json')+';',
  'const stations='+text('archive.json')+';',
  'const encodedForest="'+read('forest.bin').toString('base64')+'";',
  'const urls='+JSON.stringify(urls)+';',shared,text('worker.mjs')
].join('\n');
mkdirSync('dist/server',{recursive:true});
mkdirSync('dist/.openai',{recursive:true});
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
writeFileSync('dist/server/index.js',built);
console.log('Built server with',modelCount(),'trees and',Object.keys(files).length,'public resources');
function modelCount(){return JSON.parse(text('model.json')).starts.length}
