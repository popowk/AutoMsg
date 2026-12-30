'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert.ok(i>=0&&j>i);return source.slice(i,j);};
function setup(){
 const code=extract('async function fetchPreviewBlob(','function clearQR(){')+extract('function clearPreviewTools(){','async function loadBackups(');
 return new Function(`
  let previewController=null,previewURL='',account='A',revision=0,panel='media',seq=0;
  const requests=[],revoked=[],controls=new Map();
  const $=id=>{if(!controls.has(id))controls.set(id,{open:false,textContent:'',children:[],replaceChildren(){this.children=[];},append(el){this.children.push(el);},showModal(){if(this.open)throw Error('already open');this.open=true;},close(){this.open=false;}});return controls.get(id);};
  const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,activePanel=()=>panel;
  class AbortController{constructor(){this.signal={aborted:false};}abort(){this.signal.aborted=true;}}
  const requestSignals={timeout:()=>({aborted:false}),any:signals=>({get aborted(){return signals.some(s=>s.aborted);}})};
  const fetch=(url,opt)=>new Promise(resolve=>requests.push({url,signal:opt.signal,resolve}));
  const URL={createObjectURL:()=>('blob:'+ ++seq),revokeObjectURL:url=>revoked.push(url)};
  const document={createElement:tag=>({tagName:tag.toUpperCase()})};
  ${code}
  return {previewFile,resetPreview,requests,revoked,controls,change:()=>revision++,panel:p=>panel=p};
 `)();
}
const response=()=>({ok:true,blob:async()=>({type:'image/png'})});
test('new attachment preview cancels the earlier request and ignores its late result',async()=>{
 const h=setup(),a=h.previewFile('/old','old'),b=h.previewFile('/new','new');
 assert.equal(h.requests[0].signal.aborted,true);
 h.requests[1].resolve(response());await b;h.requests[0].resolve(response());await a;
 assert.equal(h.controls.get('preview-title').textContent,'new');assert.equal(h.controls.get('preview-dialog').open,true);
 const c=h.previewFile('/third','third');h.requests[2].resolve(response());await c;
 assert.deepEqual(h.revoked,['blob:1']);h.resetPreview();assert.deepEqual(h.revoked,['blob:1','blob:2']);
 assert.equal(h.controls.get('preview-dialog').open,false);
});
test('account revision and tab changes invalidate stale attachment responses',async()=>{
 const h=setup(),a=h.previewFile('/a','a');h.change();h.requests[0].resolve(response());await a;
 assert.equal(h.controls.get('preview-title'),undefined);
 const b=h.previewFile('/b','b');h.panel('inbox');h.requests[1].resolve(response());await b;
 assert.equal(h.controls.get('preview-title'),undefined);
 const c=h.previewFile('/c','c');h.resetPreview();assert.equal(h.requests[2].signal.aborted,true);h.requests[2].resolve(response());await c;
 assert.equal(h.controls.get('preview-dialog').open,false);
});

test('image previews can show original pixels and download locally, then release their URL',async()=>{
 const h=setup();
 await h.previewFile(new Blob(['image'],{type:'image/png'}),'sample.png');
 const image=h.controls.get('preview-content').children[0],zoom=h.controls.get('preview-zoom'),save=h.controls.get('preview-download');
 assert.equal(image.className,'fit-size');assert.equal(save.href,'blob:1');assert.equal(save.download,'sample.png');
 assert.equal(zoom.hidden,false);zoom.onclick();assert.equal(image.className,'original-size');
 image.onclick();assert.equal(image.className,'fit-size');
 h.resetPreview();assert.equal(zoom.hidden,true);assert.equal(save.hidden,true);assert.equal(save.href,'');assert.deepEqual(h.revoked,['blob:1']);
});
