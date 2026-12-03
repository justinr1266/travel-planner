// Compact schedule-derived data from WhatFliesWhere (CC BY 4.0).
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT='https://whatflieswhere.com/data';
const LICENSE='https://creativecommons.org/licenses/by/4.0/';
function csvRows(text){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(field);field='';}
    else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(Boolean))rows.push(row);row=[];field='';}
    else field+=c;
  }
  if(quoted)throw Error('Unterminated CSV quotation');
  if(field||row.length){row.push(field);rows.push(row);}return rows;
}
function readTable(text,required){
  const [header,...rows]=csvRows(text.replace(/^\uFEFF/,''));
  if(!header)throw Error('Empty CSV');const cols=new Map(header.map((v,i)=>[v.trim(),i]));
  for(const key of required)if(!cols.has(key))throw Error(`Missing CSV column: ${key}`);
  return rows.map(row=>{if(row.length!==header.length)throw Error('Malformed CSV row');return key=>row[cols.get(key)]?.trim();});
}
const code=v=>/^[A-Z]{3}$/.test(v||'');
function count(v){if(!/^\d+$/.test(v||'')||!Number.isSafeInteger(Number(v)))throw Error(`Invalid count: ${v}`);return Number(v);}
function day(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v||'')||!Number.isFinite(Date.parse(v)))throw Error(`Invalid snapshot date: ${v}`);return v;}
export function buildFlightNetwork(airportCsv,routeCsv,{minAirports=1000,minRoutes=10000}={}){
  const airports=new Map(),routes=new Map(),airportDates=new Set(),routeDates=new Set();
  for(const get of readTable(airportCsv,['iata','country_code','nonstop_destinations','countries_served','weekly_departures','airlines','as_of'])){
    const iata=get('iata'),country=get('country_code');
    if(!code(iata)||!/^[A-Z]{2}$/.test(country)||airports.has(iata))throw Error(`Invalid or duplicate airport: ${iata}`);
    airports.set(iata,[iata,country,...['nonstop_destinations','countries_served','weekly_departures','airlines'].map(k=>count(get(k)))]);airportDates.add(day(get('as_of')));
  }
  for(const get of readTable(routeCsv,['from_iata','to_iata','distance_km','as_of'])){
    const from=get('from_iata'),to=get('to_iata'),km=Number(get('distance_km')),key=`${from}|${to}`;
    if(!airports.has(from)||!airports.has(to)||from===to||!Number.isFinite(km)||km<=0||km>21000||routes.has(key))throw Error(`Invalid or duplicate route: ${key}`);
    routes.set(key,[from,to,km]);routeDates.add(day(get('as_of')));
  }
  if(airports.size<minAirports||routes.size<minRoutes)throw Error('Dataset appears incomplete; existing snapshot unchanged');
  return {airports:[...airports.values()].sort((a,b)=>a[0].localeCompare(b[0])),routes:[...routes.values()].sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1])),meta:{source:'WhatFliesWhere',airportSource:ROOT,routeSource:`${ROOT}/routes`,license:LICENSE,airportDates:[...airportDates].sort(),routeDates:[...routeDates].sort(),airportCount:airports.size,routeCount:routes.size}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
  try{
    async function load(flag,url){const local=process.argv.slice(2).find(a=>a.startsWith(`${flag}=`))?.slice(flag.length+1);if(local)return fs.readFile(local,'utf8');const r=await fetch(url,{signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error(`Download failed: ${r.status} ${url}`);return r.text();}
    const [a,r]=await Promise.all([load('--airports',`${ROOT}/airports.csv`),load('--routes',`${ROOT}/routes.csv`)]);
    const data=buildFlightNetwork(a,r);
    const target=fileURLToPath(new URL('../flight-network-data.mjs',import.meta.url));
    await fs.writeFile(`${target}.tmp`,`// Adapted from WhatFliesWhere airport and route data: ${ROOT} and ${ROOT}/routes\n// CC BY 4.0: ${LICENSE}. Columns reduced and compacted.\n// Published network evidence only; no date-specific fares or availability.\nexport const FLIGHT_NETWORK_DATA = ${JSON.stringify(data)};\n`);
    await fs.rename(`${target}.tmp`,target);
    console.log(`Imported ${data.airports.length} airports and ${data.routes.length} directed routes. Airport dates: ${data.meta.airportDates.join(', ')}; route dates: ${data.meta.routeDates.join(', ')}. Restart server, reload Chrome, and start a fresh trip.`);
  }catch(error){console.error(error.message);console.error(`Download CSVs from ${ROOT} and ${ROOT}/routes, then use --airports=/path/airports.csv --routes=/path/routes.csv. Existing snapshot unchanged.`);process.exitCode=1;}
}
