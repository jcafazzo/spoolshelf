import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert';
const code = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
const data = [['id','brand','material','color','finish','diameter_mm','net_weight_g','remaining_g','slot','printer_label','notes','updated_at'],
 ['sp-1','Elegoo','PLA','Red','Silk',1.75,1000,'','CANVAS 4','Elegoo PLA Red Copper','','x']];
const sheet = { getLastRow:()=>data.length, getLastColumn:()=>data[0].length,
  getRange:(r,c,nr,nc)=>({ getValues:()=>data.slice(r-1,r-1+nr).map(x=>x.slice(c-1,c-1+nc)), setValues:(v)=>{ v.forEach((row,i)=>{data[r-1+i]=row.slice()}) } }),
  appendRow:(row)=>data.push(row) };
const ctx = { SpreadsheetApp:{ openById:()=>({getSheetByName:()=>sheet}), getActive:()=>({getSheetByName:()=>sheet}) },
  ContentService:{ createTextOutput:(s)=>({s, setMimeType(){return this}}), MimeType:{JSON:1} },
  LockService:{ getScriptLock:()=>({waitLock(){},releaseLock(){}}) }, Utilities:{ getUuid:()=>'abcdef12-0000' }, Date, JSON, String, Number, isNaN };
vm.createContext(ctx); vm.runInContext(code, ctx);
const call = (f, a) => JSON.parse(ctx[f](a).s);
let r = call('doGet', { parameter:{} }); assert(r.ok && r.rows.length===1 && r.rows[0].brand==='Elegoo');
r = call('doPost', { postData:{ contents: JSON.stringify({action:'upsert', spool:{brand:'Prusament', material:'PETG', color:'Orange', diameter_mm:'1.75', net_weight_g:'1000', remaining_g:'' }}) } });
assert(r.ok && r.mode==='added' && r.id==='sp-abcdef12'); assert.equal(data.length,3); assert.equal(data[2][5],1.75);
r = call('doPost', { postData:{ contents: JSON.stringify({action:'upsert', spool:{id:'sp-1', remaining_g: 640 }}) } });
assert(r.ok && r.mode==='updated'); assert.equal(data[1][7],640); assert.equal(data[1][1],'Elegoo'); assert.equal(data[1][8],'CANVAS 4');
r = call('doPost', { postData:{ contents: '{bad' } }); assert(!r.ok);
console.log('Code.gs mock tests passed');
