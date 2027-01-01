'use strict';
const $=id=>document.getElementById(id);
const beijingTime=value=>{const n=new Date(value).getTime();return Number.isFinite(n)?new Date(n+8*3600000).toISOString().slice(0,19).replace('T',' '):'—';};
let inboxFingerprint='',chatFingerprint='',statsFingerprint='',accountRevision=0,loadingAccount=false,pollTimer=null,pollRunning=false;
const activePanel=()=>document.querySelector('[data-panel]:not([hidden])')?.dataset.panel;
const snapshot=()=>({account,revision:accountRevision});
const isCurrent=s=>s.account===account&&s.revision===accountRevision;
let setup=false,rules=[],account='',dirty=false,selectedCustomer='',page=1,mediaItems=[],quickItems=[],events=null,live=false,eventTimer=null,archivedAccount=false;
// Embedded WebViews may implement AbortController but lack either static helper.
const requestSignals=(()=>{
 const releases=new WeakMap();
 function release(signal){const dispose=releases.get(signal);if(dispose){releases.delete(signal);dispose();}}
 function timeout(ms){
  if(typeof globalThis.AbortSignal?.timeout==='function')return globalThis.AbortSignal.timeout(ms);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);
  releases.set(controller.signal,()=>clearTimeout(timer));
  return controller.signal;
 }
 function any(signals){
  if(typeof globalThis.AbortSignal?.any==='function')return globalThis.AbortSignal.any(signals);
  const controller=new AbortController();
  const stop=()=>{release(controller.signal);controller.abort();};
  releases.set(controller.signal,()=>signals.forEach(s=>s.removeEventListener('abort',stop)));
  for(const signal of signals){
   if(signal.aborted){stop();break;}
   signal.addEventListener('abort',stop,{once:true});
  }
  return controller.signal;
 }
 return {timeout,any,release};
})();
async function api(path,data,params={},scope=account){
  const query=new URLSearchParams(params);if(scope)query.set('account',scope);
  const write=data!==undefined;
  // Speech may spend 60s queued, 45s downloading and 45s recognizing.
  // Never retry a mutation merely because its response did not arrive.
  const signal=requestSignals.timeout(write?180000:30000);
  let response,value;
  try{
    const multipart=write&&typeof FormData!=='undefined'&&data instanceof FormData;
    response=await fetch('/api/'+path+'?'+query,multipart?{method:'POST',body:data,signal}:write?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal}:{signal});
    value=await response.json();
  }catch{
    if(signal.aborted)throw Error(write?'等待响应超时，操作结果未确认，请核对后再试':'请求超时，请稍后刷新');
    if(response)throw Error(write?'响应格式异常，操作结果未确认，请核对后再试':'服务响应异常，请稍后刷新');
    throw Error(write?'连接中断，操作结果未确认，请核对后再试':'连接中断，请检查服务后刷新');
  }finally{requestSignals.release?.(signal);}
  if(!response.ok){const err=Error(value?.error||(response.status===401?'登录已过期，请重新登录':'请求失败（HTTP '+response.status+'）'));err.status=response.status;
    if(path==='reply'&&value?.rejected===true)err.replyRejected=true;throw err;}
  if(!value||typeof value!=='object')throw Error(write?'响应格式异常，操作结果未确认，请核对后再试':'服务响应异常，请稍后刷新');
  return value;
}
// Global settings and application health must not depend on a selected WhatsApp account.
const globalApi=(path,data)=>api(path,data,{},'');
const configDrafts=new Set(),configStates={account:'account-save-state',notify:'notify-save-state',speech:'speech-save-state',vision:'vision-save-state',translation:'translation-save-state',intent:'intent-save-state',update:'update-save-state'};
function recognitionDirty(){const dirty=configDrafts.has('speech')||configDrafts.has('vision');$('recognition-save-state').textContent=dirty?'未保存':'';$('recognition-save-state').classList.toggle('is-dirty',dirty);}
function configChanged(key){configDrafts.add(key);$(configStates[key]).textContent='未保存';$(configStates[key]).classList.add('is-dirty');if(key==='speech'||key==='vision')recognitionDirty();}
function configSaved(key){configDrafts.delete(key);$(configStates[key]).textContent='';$(configStates[key]).classList.remove('is-dirty');if(key==='speech'||key==='vision')recognitionDirty();}
for(const [id,key] of [['wa-form','account'],['notification-form','notify'],['speech-form','speech'],['vision-form','vision'],['translation-form','translation'],['intent-recognition-form','intent']])$(id).addEventListener('input',()=>configChanged(key));
for(const id of ['update-proxy','update-automatic'])$(id).addEventListener('input',()=>configChanged('update'));
function connectionState(s){return ({WORKING:'在线',CONFIGURED:'已配置',STOPPED:'已停止',STARTING:'启动中',SCAN_QR_CODE:'等待扫码',RECONNECTING:'重连中',FAILED:'连接失败',LOGGED_OUT:'已退出登录',AUTH_SAVE_FAILED:'登录凭据保存失败',CONNECTION_REPLACED:'会话已被替换',ACCESS_DENIED:'接入被拒绝',AUTH_REQUIRED:'需要检查登录凭据',CONNECTED:'在线',DISCONNECTED:'已断开',OFFLINE:'离线',UNCONFIGURED:'未配置',UNAVAILABLE:'不可用'})[s]||s||'未知';}
function bindManualReplyKeys(input,form){
 let composing=false;
 input.addEventListener('compositionstart',()=>{composing=true;});
 input.addEventListener('compositionend',()=>{composing=false;});
 input.addEventListener('blur',()=>{composing=false;});
 input.addEventListener('keydown',e=>{
  // Some IMEs end composition before keydown; 229 still marks the confirmation key.
  if(e.key!=='Enter'||e.defaultPrevented||composing||e.isComposing||e.keyCode===229||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey)return;
  e.preventDefault();
  const send=form.querySelector('button[type="submit"]');
  if(!e.repeat&&!form.hidden&&!form.inert&&send&&!send.disabled)form.requestSubmit(send);
 });
}
bindManualReplyKeys($('manual-text'),$('manual-form'));
function action(fn){return async e=>{e?.preventDefault();$('error').textContent='';try{await fn();}catch(err){$('error').textContent=err.message;}};}
function element(tag,text='',cls=''){
 const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el;
}
function button(text,fn,{disabled=false,cls=''}={}){
 const el=element('button',text,cls);el.type='button';el.disabled=disabled;el.onclick=fn;return el;
}
function labeled(container,label,el){const wrap=element('label',label);wrap.append(el);container.append(wrap);return el;}
function markRulesDirty(){dirty=true;renderRuleSync();}
function field(container,label,value,fn,type='text',track=true){
 const el=element(type==='textarea'?'textarea':'input');if(type!=='textarea')el.type=type;
 if(type==='checkbox')el.checked=value;else el.value=value??'';
 el.oninput=()=>{if(track)markRulesDirty();fn(type==='checkbox'?el.checked:el.value);};return labeled(container,label,el);
}
function options(select,items,value){select.replaceChildren(...items.map(([v,t])=>new Option(t,v)));select.value=value;return select;}
function selectField(container,label,items,value,fn){
 const el=options(element('select'),items,value);el.onchange=()=>{markRulesDirty();fn(el.value);};return labeled(container,label,el);
}
function mediaField(container,label,value,fn,pdfOnly=false){
 const el=element('select');fillMedia(el,value||'',pdfOnly);el.onchange=()=>{markRulesDirty();fn(el.value);};return labeled(container,label,el);
}
function change(fn){return ()=>{fn();dirty=true;render();};}
function entry(root,children,cls='entry'){const row=element('div','',cls);row.append(...children);root.append(row);return row;}
function splitWords(value){return value.split(/[,，]/).map(s=>s.trim()).filter(Boolean);}
function getFields(schema){return Object.fromEntries(Object.entries(schema).map(([key,def])=>{const [id,type]=Array.isArray(def)?def:[def,'value'];const el=$(id);return [key,type==='number'?Number(el.value):type==='checked'?el.checked:el.value];}));}
function putFields(schema,values){for(const [key,def] of Object.entries(schema)){const [id,type]=Array.isArray(def)?def:[def,'value'];$(id)[type==='checked'?'checked':'value']=type==='checked'?!!values[key]:values[key]??'';}}
function downloadBlob(name,blob){const url=URL.createObjectURL(blob),a=element('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const levelNames={normal:'普通',medium:'中意向',high:'高意向'};
const accountFields={networkMode:'network-mode',proxyProfile:'network-profile',networkProxy:'network-url',label:'wa-label',enabled:['wa-enabled','checked']};
const secondaryNoticeFields={url:'notify-secondary-url',format:'notify-secondary-format',secret:'notify-secondary-secret',clearSecret:['notify-secondary-clear-secret','checked'],enabled:['notify-secondary-enabled','checked'],accountHealth:['notify-secondary-health','checked'],handoffReminder:['notify-secondary-handoff','checked'],handoffMinutes:['notify-secondary-handoff-minutes','number'],loginLink:['notify-secondary-link','checked'],loginLinkMinutes:['notify-secondary-link-minutes','number']};
const noticeFields={url:'notify-url',format:'notify-format',secret:'notify-secret',clearSecret:['notify-clear-secret','checked'],enabled:['notify-enabled','checked'],accountHealth:['notify-account-health','checked'],handoffReminder:['notify-handoff','checked'],handoffMinutes:['notify-handoff-minutes','number'],loginLink:['notify-login-link','checked'],loginLinkMinutes:['notify-login-link-minutes','number']};
let selectedRuleId='',expandedStep=null,ruleWritePending=false,localeEdit='';
const replyLanguages=[['en','English'],['zh','中文'],['ms','Bahasa Melayu'],['id','Bahasa Indonesia'],['vi','Tiếng Việt'],['es','Español'],['fr','Français'],['pt','Português'],['ar','العربية'],['bn','বাংলা'],['ne','नेपाली']];
const modeNames={contains:'任一关键词',all:'全部关键词',exact:'完全匹配',welcome:'目录欢迎语',fallback:'默认回复'};
function catalogOnlyRule(rule){return rule?.intent==='Catalog'&&rule.menu===false&&!['welcome','fallback'].includes(rule.mode);}
function ruleTitle(rule){return catalogOnlyRule(rule)?'产品目录 PDF':rule.intent||'未命名规则';}
function matchingRules(){
 const q=$('rule-search').value.trim().toLowerCase(),status=$('rule-filter').value;
 return rules.filter(r=>{
  const pdf=catalogOnlyRule(r);
  if(status==='catalog'){if(!pdf)return false;}
  else if(!q&&pdf||status&&(r.enabled===false?'disabled':'enabled')!==status)return false;
  return !q||[ruleTitle(r),r.intent,...r.keywords].some(v=>String(v).toLowerCase().includes(q));
 });
}
let rulesVersion='',ruleConflict=false,ruleSyncFailed=false,ruleSyncedAt=0,ruleReadSerial=0,ruleReading=null;
function renderRuleSync(){
 const label=accountChoices.find(row=>row.phone===account)?.label;
 $('rule-scope').textContent=account?label||account:'默认规则 · 新账号继承';
 const state=$('rule-save-state');
 state.textContent=ruleConflict?'后台有新版本 · 编辑未覆盖':dirty?'有未保存编辑':ruleSyncFailed?'同步失败 · 保留上次版本':ruleSyncedAt?'已与后台同步':'尚未同步';
 state.title=ruleSyncedAt?'上次核对：'+beijingTime(ruleSyncedAt)+'（北京时间）':'';
 state.classList.toggle('is-dirty',dirty||ruleConflict);
 const control=$('rule-sync');control.textContent=ruleConflict?'读取新版本':'读取后台';
 control.disabled=ruleWritePending;
 $('save').disabled=ruleWritePending||ruleConflict;
}
function rememberRuleVersion(version){
 if(typeof version==='string'&&version)rulesVersion=version;
 ruleConflict=false;ruleSyncFailed=false;ruleSyncedAt=Date.now();renderRuleSync();
}
function noteRuleWriteError(error){if(error.status===409){ruleConflict=true;renderRuleSync();}}
async function refreshRules(manual=false){
 if(loadingAccount||accountLoadFailed||$('dashboard').hidden||ruleWritePending)return;
 const scope=snapshot(),version=rulesVersion,wasDirty=dirty;
 if(manual&&dirty&&!confirm('读取后台将放弃当前未保存的规则编辑，继续？'))return;
 if(!manual&&ruleReading&&isCurrent(ruleReading.scope))return ruleReading.promise;
 const draft=manual&&wasDirty?JSON.stringify(rules):null,request=++ruleReadSerial;
 const flight={scope,promise:null};
 ruleReading=flight;
 flight.promise=(async()=>{
  try{
   const result=await api('rules-state',undefined,{version:manual?'':version},scope.account);
   if(!isCurrent(scope)||request!==ruleReadSerial||ruleWritePending||rulesVersion!==version)return;
   if(typeof result.version!=='string'||!result.version)throw Error('无法读取当前规则版本');
   if(result.version!==version&&(dirty&&!manual||$('catalogue-dialog').open)){
    ruleConflict=true;ruleSyncFailed=false;ruleSyncedAt=Date.now();renderRuleSync();return;
   }
   if(manual&&(dirty&&!wasDirty||draft!==null&&JSON.stringify(rules)!==draft))throw Error('读取期间规则有新编辑，已保留。请重新确认后再读取。');
   if(Array.isArray(result.rules)){
    rules=result.rules;dirty=false;expandedStep=null;rememberRuleVersion(result.version);render();
   }else rememberRuleVersion(result.version);
  }catch(error){
   if(isCurrent(scope)&&request===ruleReadSerial){ruleSyncFailed=true;renderRuleSync();}
   if(manual)throw error;
  }finally{if(ruleReading===flight)ruleReading=null;}
 })();
 return flight.promise;
}
$('rule-sync').onclick=action(()=>refreshRules(true));
$('rule-filter').onchange=()=>render();
let ruleListFingerprint='';
function renderRuleList(){
 const list=$('rule-list'),visible=matchingRules(),enabledCount=visible.filter(r=>r.enabled!==false).length;
 $('rule-count').textContent=visible.length+' 条 · '+enabledCount+' 条启用';
 renderRuleSync();
 const fingerprint=JSON.stringify([account,selectedRuleId,rules.length,visible.map(r=>[r.id,r.intent,r.enabled!==false,r.mode,(r.steps||[]).length,r.menu!==false,r.receptionMode])]);
 if(fingerprint===ruleListFingerprint)return;
 ruleListFingerprint=fingerprint;const scroll=list.scrollTop,focused=document.activeElement?.closest?.('.rule-list-item')?.dataset.ruleId;list.replaceChildren();
 for(const r of visible){const row=button('',()=>{selectedRuleId=r.id;localeEdit='';render();},{cls:'rule-list-item'});row.dataset.ruleId=r.id;row.setAttribute('aria-pressed',String(r.id===selectedRuleId));const title=element('span',ruleTitle(r),'rule-list-title');const status=element('small',r.enabled===false?'已停用':'已启用',r.enabled===false?'':'rule-enabled');const meta=element('small',modeNames[r.mode]+' · '+(r.receptionMode==='quick'?'直接接待':(r.steps||[]).length+' 步')+(r.menu!==false&&!['welcome','fallback'].includes(r.mode)?' · 目录':''),'rule-list-meta');row.append(title,status,meta);list.append(row);}
 if(!visible.length)list.append(element('p',rules.length?'没有匹配的规则':'暂无规则，请新增','muted rule-empty'));
 if(focused){const target=[...list.querySelectorAll('.rule-list-item')].find(row=>row.dataset.ruleId===focused);target?.focus({preventScroll:true});}list.scrollTop=scroll;
}
function ruleGroup(parent,title,cls=''){const section=element('section','','rule-group '+cls);section.append(element('h3',title,'wide'));parent.append(section);return section;}
// Keep workflow edits referentially consistent across all languages.
function canMoveStep(steps,from,to){
 if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=steps.length||to>=steps.length||from===to)return false;
 const order=[...steps];order.splice(to,0,order.splice(from,1)[0]);
 return order.every((step,index)=>(step.branches||[]).every(b=>b.target==='@end'||order.findIndex(s=>s.field===b.target)>index));
}
function renameStep(rule,step,value){
 const next=value.trim(),old=step.field;
 if(!next||rule.steps.some(s=>s!==step&&s.field.trim()===next))return false;
 if(old===next)return true;
 for(const l of Object.values(rule.locales||{}))for(const s of l.steps||[])if(s.field===old)s.field=next;
 if(old)for(const s of rule.steps)for(const b of s.branches||[])if(b.target===old)b.target=next;
 step.field=next;
 return true;
}
function removeStep(rule,step){
 const index=rule.steps.indexOf(step);if(index<0)return false;
 for(const l of Object.values(rule.locales||{}))if(l.steps)l.steps=l.steps.filter(s=>s.field!==step.field);
 for(const s of rule.steps)if(s.branches)s.branches=s.branches.filter(b=>b.target!==step.field);
 rule.steps.splice(index,1);return true;
}
function updateStepChoices(rule,step,choices){
 if(JSON.stringify(step.choices||[])===JSON.stringify(choices))return false;
 // A translation is positional: an edited/reordered default choice list
 // invalidates old translated options, but not translated questions.
 for(const l of Object.values(rule.locales||{}))for(const s of l.steps||[])if(s.field===step.field)delete s.choices;
 const norm=s=>String(s).normalize('NFKC').trim().toLowerCase();
 step.branches=(step.branches||[]).filter(b=>choices.some(c=>norm(c)===norm(b.answer)));
 step.choices=choices;return true;
}
let advancedRuleId='',advancedRuleOpen=false;
function ruleAdvanced(rule){
 const advanced=element('details','','rule-advanced');advanced.append(element('summary','高级设置 · 排除词 / 优先级 / 等级 / 时段'));
 if(advancedRuleId!==rule.id){advancedRuleId=rule.id;advancedRuleOpen=false;}
 advanced.open=advancedRuleOpen;advanced.ontoggle=()=>{if(advanced.isConnected&&advancedRuleId===rule.id)advancedRuleOpen=advanced.open;};
 return advanced;
}
function render(){
  $('rules').replaceChildren();
  const visible=matchingRules();
  if(!visible.some(r=>r.id===selectedRuleId)){selectedRuleId=visible[0]?.id||'';localeEdit='';expandedStep=null;}
  renderRuleList();
  const i=rules.findIndex(r=>r.id===selectedRuleId);
  if(i<0){$('rules').append(element('p','选择或新增规则开始编辑','muted rule-empty'));return;}
  const r=rules[i],panel=element('div','','rule-edit-panel'),header=element('div','','rule-editor-heading');
  header.append(element('h3',ruleTitle(r)),button('复制',change(()=>{const clone=JSON.parse(JSON.stringify(r));clone.id=newId();clone.intent+='（副本）';if(['welcome','fallback'].includes(clone.mode)){clone.mode='contains';clone.keywords=['replace-me'];clone.enabled=false;}rules.splice(i+1,0,clone);selectedRuleId=clone.id;localeEdit='';$('rule-search').value='';})),button('删除',action(async()=>{if(ruleWritePending||ruleConflict)return;if(!confirm('永久删除此规则？立即生效，其他未保存修改不受影响。'))return;const current=account,revision=accountRevision;ruleWritePending=true;$('save').disabled=true;try{const result=await api('rule-delete',{id:r.id,version:rulesVersion},{},current);if(current!==account||revision!==accountRevision)return;rules=rules.filter(item=>item.id!==r.id);rememberRuleVersion(result.version);render();$('error').textContent='规则已删除';}catch(error){noteRuleWriteError(error);throw error;}finally{ruleWritePending=false;renderRuleSync();}}),{cls:'rule-delete'}));panel.append(header);
  const enabled=field(header,'启用规则',r.enabled!==false,v=>r.enabled=v,'checkbox');enabled.parentElement.className='rule-header-enabled';
  header.insertBefore(enabled.parentElement,header.children[1]);
  const editor=element('div','','rule-editor-body');
  const node=ruleGroup(editor,'识别客户需求');
  field(node,'意向名称',r.intent,v=>{r.intent=v;header.querySelector('h3').textContent=v||'未命名规则';});
  selectField(node,'匹配方式',[['contains','任一关键词'],['all','全部关键词'],['exact','完全匹配'],['welcome','目录欢迎语（首次未匹配）'],['fallback','默认回复（未匹配）']],r.mode,v=>{r.mode=v;render();});
  const regular=!['welcome','fallback'].includes(r.mode);
  if(regular){
    const keywords=field(node,'关键词（逗号分隔）',r.keywords.join(', '),v=>r.keywords=splitWords(v));keywords.parentElement.classList.add('wide');keywords.placeholder='例如：price, buy, 报价';
  }
  const canChooseMode=r.mode==='contains'&&['Purchase','Distributor','OEM/ODM','Support','Catalog'].includes(r.intent);
  if(regular){
    const reception=ruleGroup(editor,'接待设置');
    if(canChooseMode)selectField(reception,'接待模式',[['quick','直接接待 · 转人工'],['flow','多轮问答']],r.receptionMode||'flow',v=>{r.receptionMode=v;if(v==='quick')r.handoff=true;localeEdit='';markRulesDirty();render();});
    selectField(reception,'广告客户入口',[['','自动（按采购/代理名称）'],['purchase','采购销售'],['distributor','代理合作'],['none','不作为广告入口']],r.adRole||'',v=>{if(v)r.adRole=v;else delete r.adRole;});
    const menu=field(reception,'显示在接待菜单',r.menu!==false,v=>r.menu=v,'checkbox');menu.parentElement.classList.add('toggle');
  }
  const response=ruleGroup(editor,'回复话术','rule-copy');
  const toolbar=element('div','','rule-copy-toolbar');
  toolbar.append(response.firstElementChild);response.append(toolbar);
  const configured=Object.keys(r.locales||{});
  const picker=options(element('select'),[['',r.receptionMode==='quick'?'默认英语':'默认话术'],...replyLanguages.filter(([code])=>r.receptionMode!=='quick'||code!=='en').map(([code,name])=>[code,name+(configured.includes(code)?' · 已配置':'')])],localeEdit);
  picker.dataset.ruleLocale='true';
  labeled(toolbar,'话术语言',picker);
  picker.onchange=()=>{localeEdit=picker.value;render();$('rules').querySelector('[data-rule-locale]')?.focus({preventScroll:true});};
  if(localeEdit){
    response.append(element('p','仅修改当前语言文字；流程与附件共用默认配置。','muted wide'));
    const form=element('div','','stack wide');response.append(form);
    function localizedEditor(){
      form.replaceChildren();const lang=localeEdit;
      const current=()=>r.locales?.[lang]||{};
      const put=(key,value)=>{r.locales??={};r.locales[lang]??={};r.locales[lang][key]=value;};
      field(form,'目录名称',current().label||'',v=>put('label',v)).placeholder=r.intent;
      const translated=field(form,r.receptionMode==='quick'?'普通客户 · 明确需求回复':'首轮回复',current().reply||'',v=>put('reply',v),'textarea');translated.rows=3;translated.placeholder=r.receptionMode==='quick'?quickDefaultLocale(r,lang).reply||r.reply:'留空使用原话术';translated.parentElement.classList.add('wide');
      if(r.receptionMode==='quick'&&['Purchase','Distributor'].includes(r.intent)||r.receptionMode!=='quick'&&r.steps.length){const completion=field(form,r.receptionMode==='quick'?'广告客户 · 结束回复':'结束回复',current().completion||'',v=>put('completion',v),'textarea');completion.rows=2;completion.parentElement.classList.add('wide');}
      if(r.receptionMode==='quick'&&r.intent==='Support')supportFollowupField(form,lang,current().supportFollowupReply,v=>put('supportFollowupReply',v));
      for(const step of (r.receptionMode==='quick'?[]:r.steps.filter(s=>s.field))){
        const read=()=>current().steps?.find(s=>s.field===step.field)||{};
        const update=(key,value)=>{r.locales??={};const l=r.locales[lang]??={};l.steps??=[];let entry=l.steps.find(s=>s.field===step.field);if(!entry){entry={field:step.field};l.steps.push(entry);}entry[key]=value;};
        const q=field(form,step.field+' · 提问',read().question||'',v=>update('question',v),'textarea');q.rows=2;q.placeholder=step.question;q.parentElement.classList.add('wide');
        if(step.type==='choice'){const c=field(form,step.field+' · 选项（每行一个，顺序不变）',(read().choices||[]).join('\n'),v=>update('choices',v.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)),'textarea');c.rows=3;c.placeholder=(step.choices||[]).join('\n');c.parentElement.classList.add('wide');}
      }
      form.append(button('恢复默认话术',()=>{if(r.receptionMode==='quick'){r.locales??={};r.locales[lang]=quickDefaultLocale(r,lang);markRulesDirty();localizedEditor();}else if(r.locales?.[lang]){delete r.locales[lang];markRulesDirty();localizedEditor();}}));
    }

    localizedEditor();panel.append(editor);$('rules').append(panel);return;
  }
    if(r.receptionMode==='quick'){
      const reply=field(response,'普通客户 · 明确需求回复',r.reply,v=>r.reply=v,'textarea');reply.rows=3;reply.parentElement.classList.add('wide');
      if(['Purchase','Distributor'].includes(r.intent)){
        const ending=field(response,'广告客户 · 结束回复',r.completion||'',v=>r.completion=v,'textarea');ending.rows=3;ending.parentElement.classList.add('wide');
      }
      if(r.intent==='Support'){
        field(response,'客户催技术支持后，可继续补充故障、型号或图片。转人工满 5 分钟且无人回复才补发，24 小时内最多一次',r.supportFollowupEnabled!==false,v=>r.supportFollowupEnabled=v,'checkbox').parentElement.classList.add('toggle');
        supportFollowupField(response,'en',r.supportFollowupReply,v=>r.supportFollowupReply=v);
      }
      if(r.intent!=='Support'){
        mediaField(response,'发送产品 PDF',r.completionMediaId||r.mediaId||'',v=>{r.completionMediaId=v;r.mediaId='';},true);
        if(!r.completionMediaId&&!r.mediaId)response.append(element('p','未关联产品 PDF：仅发送话术。请在素材管理或目录配置中选择。','muted wide'));
      }
      const handoff=field(response,'完成后转人工',!!r.handoff,v=>r.handoff=v,'checkbox');handoff.parentElement.classList.add('toggle');
      const advanced=ruleAdvanced(r);
      const match=ruleGroup(advanced,'匹配条件');
      const exclude=field(match,'排除词（选填）',(r.exclusions||[]).join(', '),v=>r.exclusions=splitWords(v));exclude.parentElement.classList.add('wide');
      field(match,'优先级',r.priority,v=>r.priority=Number(v),'number');
      selectField(match,'意向等级',Object.entries(levelNames),r.level||'normal',v=>r.level=v);
      const defaultSchedule={zone:'Asia/Shanghai',days:[1,2,3,4,5],start:'09:00',end:'18:00'};
      const timing=ruleGroup(advanced,'触发时段');r.schedule??={...defaultSchedule,mode:'any'};
      selectField(timing,'触发时间',[['any','全天'],['inside','工作时间'],['outside','非工作时间']],r.schedule.mode,v=>{r.schedule={...defaultSchedule,...r.schedule,mode:v};advancedRuleOpen=true;render();});
      if(r.schedule.mode!=='any'){field(timing,'时区（IANA）',r.schedule.zone,v=>r.schedule.zone=v);field(timing,'工作日（0=周日，6=周六）',r.schedule.days.join(','),v=>r.schedule.days=v.split(/[,，]/).map(x=>Number(x.trim())));field(timing,'工作开始',r.schedule.start,v=>r.schedule.start=v,'time');field(timing,'工作结束',r.schedule.end,v=>r.schedule.end=v,'time');}
      editor.append(advanced);panel.append(editor);$('rules').append(panel);return;
    }
    const reply=field(response,'首轮回复',r.reply,v=>r.reply=v,'textarea');reply.rows=3;reply.parentElement.classList.add('wide');reply.placeholder='支持 {{name}}、{{phone}}、{{field:字段名}}';
    mediaField(response,'附件',r.mediaId,v=>r.mediaId=v);
    const advanced=ruleAdvanced(r);
    const matchAdvanced=ruleGroup(advanced,'规则细节');
    if(!['welcome','fallback'].includes(r.mode)){const exclude=field(matchAdvanced,'排除词（选填）',(r.exclusions||[]).join(', '),v=>r.exclusions=splitWords(v));exclude.parentElement.classList.add('wide');}
    field(matchAdvanced,'优先级',r.priority,v=>r.priority=Number(v),'number');
    selectField(matchAdvanced,'意向等级',Object.entries(levelNames),r.level||'normal',v=>r.level=v);
    const timing=ruleGroup(advanced,'触发时段');
    const defaultSchedule={zone:'Asia/Shanghai',days:[1,2,3,4,5],start:'09:00',end:'18:00'};r.schedule??={...defaultSchedule,mode:'any'};selectField(timing,'触发时间',[['any','全天'],['inside','工作时间'],['outside','非工作时间']],r.schedule.mode,v=>{r.schedule={...defaultSchedule,...r.schedule,mode:v};advancedRuleOpen=true;render();});
    if(r.schedule.mode!=='any'){field(timing,'时区（IANA）',r.schedule.zone,v=>r.schedule.zone=v);field(timing,'工作日（0=周日，6=周六）',r.schedule.days.join(','),v=>r.schedule.days=v.split(/[,，]/).map(x=>Number(x.trim())));field(timing,'工作开始',r.schedule.start,v=>r.schedule.start=v,'time');field(timing,'工作结束',r.schedule.end,v=>r.schedule.end=v,'time');}
    const steps=document.createElement('div');steps.className='wide flow-steps';
    r.steps??=[];const title=element('h3','多轮问答 · '+r.steps.length+' 步');steps.append(title);
    const reusableStep=step=>step.type==='text'&&!step.mediaId&&/^(?:company|company name|公司|公司名称|country|country or region|国家|国家或地区)$/iu.test(step.field.trim());
    r.steps.forEach((step,j)=>{
      const block=document.createElement('div');block.className='rule flow-node';block.dataset.collapsed=String(expandedStep!==step);
      const heading=document.createElement('strong');heading.textContent=(j+1)+'. '+(step.field||'未命名步骤');heading.title=step.question||'';heading.draggable=true;heading.ondragstart=e=>{e.dataTransfer.setData('text/plain',i+':'+j);};block.ondragover=e=>e.preventDefault();block.ondrop=e=>{e.preventDefault();const [ri,from]=e.dataTransfer.getData('text/plain').split(':').map(Number);if(ri===i&&Number.isInteger(from)&&from>=0&&from<r.steps.length&&from!==j){if(!canMoveStep(r.steps,from,j)){$('error').textContent='无法移动：条件跳转只能指向后续步骤。';return;}r.steps.splice(j,0,r.steps.splice(from,1)[0]);dirty=true;render();}};const stepHead=element('div','','step-heading wide');stepHead.append(heading,button(expandedStep===step?'收起':'编辑',()=>{expandedStep=expandedStep===step?null:step;render();},{cls:'step-toggle'}));block.append(stepHead);
      for(const [label,offset] of [['上移',-1],['下移',1]])stepHead.append(button(label,change(()=>{[r.steps[j],r.steps[j+offset]]=[r.steps[j+offset],r.steps[j]];}),{disabled:!canMoveStep(r.steps,j,j+offset)}));
      if(step.type==='choice')step.branches??=[];
      if(expandedStep===step){
      mediaField(block,'步骤附件',step.mediaId,v=>{step.mediaId=v;if(!reusableStep(step))delete step.reuseKnown;render();});
      const name=field(block,'采集字段',step.field,()=>{},'text',false);
      name.oninput=()=>{};
      name.onchange=()=>{
        if(!renameStep(r,step,name.value)){name.value=step.field;$('error').textContent='采集字段不能为空或重复';return;}
        if(!reusableStep(step))delete step.reuseKnown;
        markRulesDirty();render();
      };
      const question=field(block,'提问内容',step.question,v=>{step.question=v;heading.title=v;},'textarea');question.rows=2;question.parentElement.classList.add('wide');
      selectField(block,'回答类型',[['text','文本'],['number','正整数'],['choice','选择题']],step.type,v=>{step.type=v;if(!reusableStep(step))delete step.reuseKnown;if(v!=='choice'){step.branches=[];for(const l of Object.values(r.locales||{}))for(const s of l.steps||[])if(s.field===step.field)delete s.choices;}render();});
      if(reusableStep(step)){const remember=field(block,'复用近期已采集客户资料（30天）',step.reuseKnown===true,v=>step.reuseKnown=v,'checkbox');remember.parentElement.classList.add('toggle','wide');}
      if(step.type==='choice'){
        const choiceInput=field(block,'选项（逗号分隔）',(step.choices||[]).join(', '),()=>{},'text',false);
        choiceInput.oninput=()=>{};
        choiceInput.onchange=()=>{
          const next=splitWords(choiceInput.value),old=step.choices||[];
          if(JSON.stringify(next)===JSON.stringify(old))return;
          const translated=Object.values(r.locales||{}).some(l=>l.steps?.some(s=>s.field===step.field&&s.choices?.length));
          const norm=s=>String(s).normalize('NFKC').trim().toLowerCase();
          if(next.length<2||next.length>20||next.some(s=>s.length>120)||new Set(next.map(norm)).size!==next.length){choiceInput.value=old.join(', ');$('error').textContent='请输入2至20个不重复的有效选项';return;}
          const removed=(step.branches||[]).some(b=>!next.some(c=>norm(c)===norm(b.answer)));
          if((translated||removed)&&!confirm('修改选项会清除旧翻译'+(removed?'及已失效的条件跳转':'')+'，是否继续？')){choiceInput.value=old.join(', ');return;}
          updateStepChoices(r,step,next);markRulesDirty();render();
        };
        for(const [k,b] of step.branches.entries()){
          selectField(block,'匹配答案',[['','请选择'],...step.choices.map(c=>[c,c])],b.answer,v=>b.answer=v);
          selectField(block,'跳转到',[['@end','结束流程'],...r.steps.slice(j+1).filter(s=>s.field).map(s=>[s.field,s.field])],b.target,v=>b.target=v);block.append(button('删除条件',change(()=>step.branches.splice(k,1))));
        }
        block.append(button('添加条件跳转',change(()=>step.branches.push({answer:'',target:'@end'}))));
      }
      }
      stepHead.append(button('删除',()=>{const linked=r.steps.some(s=>s!==step&&s.branches?.some(b=>b.target===step.field));if(confirm(linked?'删除此步骤及指向它的条件跳转？':'删除此问答步骤？')){removeStep(r,step);if(expandedStep===step)expandedStep=null;dirty=true;render();}},{cls:'rule-delete'}));steps.append(block);
    });
    steps.append(button('+ 添加问答步骤',change(()=>{const step={field:'',question:'',type:'text',choices:[]};r.steps.push(step);expandedStep=step;})));editor.append(steps);
    const finish=ruleGroup(editor,'流程结束');
    const handoff=field(finish,'完成后转人工',!!r.handoff,v=>r.handoff=v,'checkbox');handoff.parentElement.classList.add('toggle');
    if(r.steps.length){const completion=field(finish,'结束话术',r.completion||'',v=>r.completion=v,'textarea');completion.rows=2;completion.parentElement.classList.add('wide');mediaField(finish,'结束附件',r.completionMediaId,v=>r.completionMediaId=v);}
    editor.append(advanced);panel.append(editor);$('rules').append(panel);
}
$('rules').addEventListener('input',renderRuleList);
$('rules').addEventListener('change',renderRuleList);
let signedUser=null,accessState=null,editingUser='',grantPage=1,grantRequest=0;
function applyIdentity(user){
 signedUser=user||null;
 const limited=user?.role==='operator';
 document.body.classList.toggle('workspace',!!user);
 document.body.classList.toggle('operator',limited);
 $('signed-user').textContent=user?.username||'';
 $('self-password').hidden=!user;
 $('signed-user').title=limited?'普通用户':'管理员';
 $('username').readOnly=setup;
 if(setup)$('username').value='admin';
 else if(user)$('auth-form').reset();
 if(limited&&!['overview','inbox','media'].includes(activePanel()))tab('inbox');
}
function showUsers(data,id){
 if(data.reauth){location.reload();return;}
 accessState=data;
 $('session-days').value=data.days;
 const list=$('user-list');list.replaceChildren();
 for(const user of data.users){
  const item=button('',()=>editUser(user.id),{cls:'access-user'});
  item.dataset.user=user.id;
  item.append(element('strong',user.username+(user.id===signedUser.id?'（我）':'')),element('small',user.role==='admin'?'管理员':'普通用户 · '+user.customers.length+' 位客户','muted'));
  list.append(item);
 }
 editUser(data.users.some(u=>u.id===id)?id:'');
}
async function loadUsers(){
 const data=await globalApi('users');
 if(activePanel()==='users')showUsers(data,editingUser||data.users[0]?.id);
}
function editUser(id){
 const u=accessState.users.find(row=>row.id===id);
 editingUser=id;
 for(const item of $('user-list').children)item.setAttribute('aria-pressed',String(item.dataset.user===id));
 $('user-title').textContent=u?'编辑用户':'新增用户';
 $('user-name').value=u?.username||'';
 $('user-role').value=u?.role||'operator';
 $('user-role').disabled=id==='primary'||id===signedUser.id;
 $('user-delete').hidden=!id||$('user-role').disabled;
 $('user-password').value='';$('user-password').required=!id;
 $('user-password').placeholder=id?'留空保留原密码':'请输入登录密码';
 $('user-role').onchange();
 const select=$('grant-account'),previous=select.value;
 select.replaceChildren(...accountChoices.filter(a=>!a.archived).map(a=>new Option(a.label,a.phone)));
 if([...select.options].some(o=>o.value===previous))select.value=previous;
 $('grant-query').value='';grantPage=1;
 renderGrants();
}
$('user-role').onchange=()=>{
 const admin=$('user-role').value==='admin';
 $('user-help').textContent=admin?'可管理全部页面并查看全部客户。':'仅可使用运营页面。管理员可分配客户，也可通过有效通知链接获得客户权限。';
 $('assignment-card').hidden=admin||!accessState?.users.some(u=>u.id===editingUser&&u.role==='operator');
};
$('user-add').onclick=()=>{editUser('');$('user-name').focus();};
$('user-edit').onsubmit=action(async()=>{
 const username=$('user-name').value.trim(),role=$('user-role').value;
 const data=await globalApi('users',{id:editingUser,username,role,password:$('user-password').value});
 showUsers(data,editingUser||data.users?.find(u=>u.username===username)?.id);
 $('error').textContent='用户已保存';
});
$('user-delete').onclick=action(async()=>{
 if(confirm('删除该用户并移除其全部客户权限？客户和聊天记录会保留。'))showUsers(await globalApi('users',{id:editingUser,remove:true}),'');
});
$('session-form').onsubmit=action(async()=>{
 const data=await globalApi('session-days',{days:Number($('session-days').value)});
 if(data.reauth)return location.reload();
 $('session-days').value=data.days;$('error').textContent='登录有效期已保存';
});
async function grantChange(account,phone,enabled){
 const id=editingUser;
 const data=await globalApi('assignments',{id,account,phone,enabled});
 if(id!==editingUser)return;
 accessState=data;
 const item=[...$('user-list').children].find(el=>el.dataset.user===id);
 if(item)item.lastChild.textContent='普通用户 · '+data.users.find(u=>u.id===id).customers.length+' 位客户';
 renderGrants();
}
function renderGrants(){
 const root=$('assigned-customers');root.replaceChildren();
 const customers=accessState.users.find(u=>u.id===editingUser)?.customers||[];
 $('grant-total').textContent=customers.length+' 位客户';
 for(const {account,phone} of customers){
  const label=accountChoices.find(a=>a.phone===account)?.label||account;
  entry(root,[element('span',label+' · '+phone),button('移除',action(()=>grantChange(account,phone,false)),{cls:'text-danger'})],'grant-row');
 }
 if(!customers.length)root.append(element('p','暂无已分配客户','muted'));
 if(!$('assignment-card').hidden)action(findCustomers)();
}
async function findCustomers(){
 const request=++grantRequest,scope=$('grant-account').value,root=$('grant-results');
 root.replaceChildren();$('grant-prev').disabled=$('grant-next').disabled=true;
 if(!scope){root.append(element('p','请先添加 WhatsApp 账号','muted'));return;}
 const result=await api('customers',undefined,{q:$('grant-query').value,page:grantPage},scope);
 if(request!==grantRequest||scope!==$('grant-account').value)return;
 const customers=accessState.users.find(u=>u.id===editingUser)?.customers||[];
 for(const c of result.contacts){
  const has=customers.some(x=>x.account===scope&&x.phone===c.phone);
  entry(root,[element('span',[c.display_name||c.name,c.number||c.phone].filter(Boolean).join(' · ')),button(has?'已分配':'分配',action(()=>grantChange(scope,c.phone,true)),{disabled:has})],'grant-row');
 }
 if(!result.contacts.length)root.append(element('p','没有匹配的客户','muted'));
 $('grant-prev').disabled=grantPage===1;$('grant-next').disabled=result.contacts.length<50;
}
$('grant-account').onchange=$('grant-search').onsubmit=action(()=>{grantPage=1;return findCustomers();});
$('grant-prev').onclick=action(()=>{grantPage--;return findCustomers();});
$('grant-next').onclick=action(()=>{grantPage++;return findCustomers();});
function renderOrigin(data){
 $('web-origin').value=data.origin;
 $('web-origin-state').textContent=data.origin?'通知聊天链接优先使用 '+data.origin:'尚未识别域名，仅使用本机地址。';
}
async function loadOrigin(){renderOrigin(await globalApi('web-origin'));}
$('detect-origin').onclick=action(async()=>{
 const current=await globalApi('web-origin');
 if(!current.detected)throw Error('当前使用本机或 IP 地址，请通过 HTTPS 域名登录后识别。');
 renderOrigin(await globalApi('web-origin',{origin:current.detected}));
});
$('web-origin-form').onsubmit=action(async()=>{
 const origin=$('web-origin').value.trim().replace(/\/$/,'');
 renderOrigin(await globalApi('web-origin',{origin}));
});
let authRevision=0;
async function init(){
  const revision=++authRevision;const auth=await api('auth');if(revision!==authRevision)return;setup=!auth.configured;applyIdentity(auth.user);$('vps-migration').hidden=!auth.canMigrate;bootIdentity=auth.bootId||bootIdentity;renderUpdate(auth.version,auth.update);
  $('login').hidden=auth.authenticated;$('dashboard').hidden=!auth.authenticated;$('logout').hidden=!auth.authenticated;$('header-account').hidden=!auth.authenticated;
  $('auth-title').textContent=setup?'设置访问密码':'登录 AutoMsg';$('auth-button').textContent=setup?'设置密码':'登录';
  $('password').autocomplete=setup?'new-password':'current-password';
  $('auth-form').hidden=setup&&!auth.canSetup;
  $('auth-hint').textContent=setup&&!auth.canSetup?'请先在运行 AutoMsg 的电脑上设置密码。':'';
  if(!auth.authenticated&&!setup){try{if(sessionStorage.getItem('automsg.sessionExpired')==='1'){$('auth-hint').textContent='登录已过期，请重新登录。未保存的编辑未提交。';sessionStorage.removeItem('automsg.sessionExpired');}}catch{}}
  if(!auth.authenticated&&!setup&&(pendingNotificationTarget()||pendingLink()))$('auth-hint').textContent='请登录，登录后会打开对应的客户对话。';
  if(!auth.authenticated){resetPreview();closeQuick();$('manual-form').replyFiles?.clear();manualRequests.clear();disconnectEvents();accountLoadFailed=false;$('account-load-error').hidden=true;for(const key of Object.keys(configStates))configSaved(key);}
  if(auth.authenticated){await loadAccounts();
    if(signedUser?.role==='operator'){await loadAccount();return;}
    const status=await globalApi('status');$('status').textContent='WhatsApp '+(status.whatsapp==='configured'?'已配置':'未接入');
    await loadAccount();if(revision!==authRevision)return;
    void loadOrigin().catch(()=>{$('web-origin-state').textContent='请刷新后重新读取域名';});
    // Independent global settings must not wait on one another.
    const tasks=[['消息通知',loadNotification],['消息识别',loadRecognition],['消息翻译',loadTranslation],['智能意向识别',loadIntentRecognition],['更新设置',loadUpdateSettings]];
    const results=await Promise.allSettled(tasks.map(([,load])=>load()));
    if(revision!==authRevision)return;
    const failed=tasks.filter((_,i)=>results[i].status==='rejected').map(([name])=>name);
    if(failed.length)throw Error('部分设置读取失败：'+failed.join('、')+'。请重新登录后重试。');
  }
}
$('auth-form').onsubmit=action(async()=>{const password=$('password').value;if(setup)await api('setup',{password});await api('login',{username:$('username').value,password});$('password').value='';await init();await openNotificationConversation();});
$('logout').onclick=action(async()=>{if(hasUnsavedWork()&&!confirm('未保存的修改或回复草稿将丢失，继续？'))return;await globalApi('logout',{});clearManualRequests();account='';dirty=false;location.reload();});
function newId(){return Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');}
$('rule-search').oninput=()=>{if(matchingRules().some(r=>r.id===selectedRuleId))renderRuleList();else render();};
const {templateLocaleCopy,stepsFor,templateLocales,simplifyRules,updateQuickSales,supportReplies,supportFollowupReplies,quickSalesReply}=globalThis.AutoMsgSalesTemplates;
function supportFollowupField(container,lang,value,save){
 const note=field(container,'技术支持未回复 · 补发及建议话术',value||supportFollowupReplies[lang]||'',save,'textarea');
 note.rows=3;note.placeholder=supportFollowupReplies[lang]||'';note.parentElement.classList.add('wide');
}
function quickDefaultLocale(rule,lang){const label=(rule.intent==='OEM/ODM'?'OEM/ODM':templateLocales(rule.intent)[lang]?.label)||rule.locales?.[lang]?.label||'';return {...(label?{label}:{}),reply:rule.intent==='Support'?(supportReplies[lang]||rule.reply):quickSalesReply(lang),...(['Purchase','Distributor'].includes(rule.intent)?{completion:quickSalesReply(lang,true)}:{})};}

const customizationCopy={"en":"What products would you like to customize, and what is your estimated order quantity?","zh":"请问您需要定制什么产品？预计采购数量是多少？","ms":"Apakah produk yang anda ingin sesuaikan, dan berapakah anggaran kuantiti pesanan anda?","id":"Produk apa yang ingin Anda kustomisasi, dan berapa perkiraan jumlah pesanan Anda?","vi":"Bạn muốn tùy chỉnh sản phẩm nào và số lượng đặt hàng dự kiến là bao nhiêu?","es":"¿Qué productos desea personalizar y cuál es la cantidad estimada de su pedido?","fr":"Quels produits souhaitez-vous personnaliser et quelle quantité prévoyez-vous de commander ?","pt":"Quais produtos você deseja personalizar e qual é a quantidade estimada do seu pedido?","ar":"ما المنتجات التي ترغب في تخصيصها، وما الكمية المتوقعة للطلب؟","bn":"আপনি কোন পণ্য কাস্টমাইজ করতে চান এবং আপনার আনুমানিক অর্ডারের পরিমাণ কত?","ne":"तपाईं कुन उत्पादन अनुकूलन गर्न चाहनुहुन्छ र अनुमानित अर्डर परिमाण कति हो?"};
function customizationTemplate(id){return {id,intent:'OEM/ODM',keywords:['OEM','ODM','private label','customization','custom logo','custom brand'],level:'high',priority:20,mode:'contains',enabled:true,menu:true,adRole:'none',reply:'',steps:[{field:'Customization request',type:'text',question:customizationCopy.en}],completion:'Thank you. Our team will follow up.',handoff:true,locales:Object.fromEntries(Object.entries(templateLocaleCopy).map(([lang,c])=>[lang,{label:'OEM/ODM',completion:c[5],steps:[{field:'Customization request',question:customizationCopy[lang]}]}]))};}
const supportKeywords=["support","broken","warranty","reset","password","unbind"];
function supportTemplate(id){
 const labels=Object.fromEntries(Object.entries(templateLocaleCopy).map(([lang,c])=>[lang,c[2]]));
 return {id,intent:'Support',keywords:[...supportKeywords],level:'medium',mode:'contains',priority:10,enabled:true,reply:supportReplies.en,steps:[],completion:'',handoff:false,locales:Object.fromEntries(Object.entries(supportReplies).filter(([lang])=>lang!=='en').map(([lang,reply])=>[lang,{label:labels[lang],reply,steps:[]}]))};
}
function fillTemplateLocales(rule,defaults){
 rule.locales??={};
 for(const [lang,copy] of Object.entries(defaults)){
  const current=rule.locales[lang]??={steps:[]};
  for(const key of ['label','reply','completion'])if(copy[key]&&!current[key])current[key]=copy[key];
  current.steps??=[];
  for(const step of copy.steps||[]){
   const existing=current.steps.find(s=>s.field===step.field);
   if(!existing)current.steps.push({...step});else if(!existing.question&&step.question)existing.question=step.question;
  }
 }
}
$('add-templates').onclick=()=>{
 if(!confirm('更新标准采购、代理、定制、目录和技术支持的直接接待话术？保留附件与旧问答步骤，自定义多轮规则不覆盖。'))return;
 rules=simplifyRules(rules);
 const definitions=[['Purchase',['buy','purchase','price','quotation'],'high'],['Distributor',['distributor','dealer','reseller'],'high'],['Support',supportKeywords,'medium'],['OEM/ODM',['OEM','ODM'],'high']];
 for(const [intent,keywords,level] of definitions){
  const existing=rules.find(r=>r.intent===intent);
  if(existing){
   if(intent==='OEM/ODM'){const base=customizationTemplate(existing.id);if(existing.steps?.length===1&&existing.steps[0].field==='Customization request'&&existing.steps[0].question===customizationCopy.en&&!existing.mediaId&&!existing.steps[0].mediaId)fillTemplateLocales(existing,base.locales);}
   if(intent==='Support'){const base=supportTemplate(existing.id);if(existing.reply===base.reply&&!existing.steps?.length&&!existing.mediaId&&!existing.completionMediaId)fillTemplateLocales(existing,base.locales);}
   continue;
  }
  if(intent==='Support'){rules.push(supportTemplate(newId()));continue;}
  if(intent==='OEM/ODM'){rules.push(customizationTemplate(newId()));continue;}
  rules.push({id:newId(),intent,keywords,level,mode:'contains',priority:10,enabled:true,reply:'Thank you for contacting us.',locales:templateLocales(intent),steps:stepsFor(intent),completion:'Thank you. Our team will follow up.',handoff:true});
 }
 rules=updateQuickSales(rules);markRulesDirty();$('rule-search').value='';render();
};
const receptionMenuFields=[['welcome','菜单开场白'],['prompt','菜单底部提示'],['invalid','无效编号提示']];
const receptionFaqFields=[['email','公司邮箱'],['website','公司官网'],['contact_details','邮箱与官网'],['headquarters','总部地址'],['support_contact','技术支持联系方式'],['local_unknown','当地代理 · 未知地区'],['local_known','当地代理 · 已知地区'],['commercial','起订量、付款或样品咨询'],['shipping','运费、交期与库存'],['technical_parameters','技术参数']];
let receptionDraft=null,receptionPane='menu',receptionBusy=false;
function presentationDirty(){return !!receptionDraft&&JSON.stringify(receptionDraft.settings)!==receptionDraft.original;}
function receptionStatus(){
 const dirty=presentationDirty();
 $('reception-status').textContent=dirty?'有未保存编辑':'';
 $('reception-save').disabled=receptionBusy||!dirty;
}
function drawReception(){
 const draft=receptionDraft;if(!draft)return;
 const lang=$('reception-language').value,pane=receptionPane,root=$('reception-edit'),locale=draft.settings.locales[lang]||{},defaults=draft.defaults[lang]||{};
 $('reception-menu-tab').setAttribute('aria-pressed',String(pane==='menu'));
 $('reception-faq-tab').setAttribute('aria-pressed',String(pane==='faq'));
 $('reception-description').textContent=pane==='menu'?'菜单不是产品 PDF。调整显示顺序不会改变规则匹配优先级。':'只修改客户收到的回复，不改变原来的匹配条件或人工接管。留空沿用默认。';
 root.replaceChildren();const words=element('div','','stack');
 for(const [key,title] of (pane==='menu'?receptionMenuFields:receptionFaqFields)){
  const input=field(words,title,locale[key]||'',v=>{
   const items=draft.settings.locales[lang]??={};
   if(v.trim())items[key]=v;else delete items[key];
   if(!Object.keys(items).length)delete draft.settings.locales[lang];
   receptionStatus();if(pane==='menu')updatePreview();
  },'textarea',false);
  input.rows=2;input.maxLength=pane==='menu'?1000:2000;input.placeholder=defaults[key]||'留空使用默认话术';
 }
 root.append(words);
 let preview;
 function updatePreview(){
  if(!preview)return;
  const l=draft.settings.locales[lang]||{},items=orderedReceptionItems(draft).filter(item=>item.enabled);
  const lines=[],seen=new Set();
  for(const item of items){const name=item.labels?.[lang]||item.name,key=name.toLowerCase();if(seen.has(key))continue;seen.add(key);if(lines.length===20)break;lines.push((lines.length+1)+'. '+name);}
  preview.textContent=lines.length?[l.welcome||defaults.welcome,lines.join('\n'),l.prompt||defaults.prompt].filter(Boolean).join('\n\n'):'当前没有可显示的菜单项';
 }
 if(pane==='menu'){
  const container=element('div','','reception-order'),items=orderedReceptionItems(draft);
  container.append(element('h3','目录顺序'),element('p','只列入已在意向规则中启用目录显示的规则。灰字项目已停用。','muted'));
  for(const [i,item] of items.entries()){
   const row=element('div','','reception-order-row'),name=element('span',item.name+(item.enabled?'':' · 已停用'),item.enabled?'':'muted');
   const move=offset=>{const next=items.slice();[next[i],next[i+offset]]=[next[i+offset],next[i]];draft.settings.order=next.map(x=>x.id);drawReception();const selector=offset<0?'up':'down';root.querySelector('button[data-reception-id="'+CSS.escape(item.id)+'"][data-direction="'+selector+'"]')?.focus();};
   const up=button('上移',()=>move(-1),{disabled:i===0}),down=button('下移',()=>move(1),{disabled:i===items.length-1});
   up.dataset.receptionId=down.dataset.receptionId=item.id;up.dataset.direction='up';down.dataset.direction='down';
   up.setAttribute('aria-label','上移 '+item.name);down.setAttribute('aria-label','下移 '+item.name);row.append(name,up,down);container.append(row);
  }
  if(!items.length)container.append(element('p','当前没有目录规则','muted'));
  preview=element('pre','','reception-preview');container.append(element('h3','菜单预览'),preview);root.append(container);updatePreview();
 }
 receptionStatus();
}
function orderedReceptionItems(draft){
 const rank=new Map(draft.settings.order.map((id,i)=>[id,i]));
 return [...draft.items].sort((a,b)=>(rank.get(a.id)??10000)-(rank.get(b.id)??10000));
}
$('reception-presentation').onclick=action(async()=>{
 const scope=snapshot(),value=await api('reception-presentation',undefined,{},scope.account);
 if(!isCurrent(scope)||$('reception-dialog').open)return;
 receptionDraft={...value,scope,original:JSON.stringify(value.settings)};receptionPane='menu';
 options($('reception-language'),replyLanguages,'en');drawReception();$('reception-dialog').showModal();
});
$('reception-language').onchange=()=>drawReception();
$('reception-menu-tab').onclick=()=>{receptionPane='menu';drawReception();};
$('reception-faq-tab').onclick=()=>{receptionPane='faq';drawReception();};
function closeReception(){
 if(receptionBusy||presentationDirty()&&!confirm('放弃未保存的接待设置？'))return;
 $('reception-dialog').close();receptionDraft=null;
}
$('reception-close').onclick=closeReception;
$('reception-dialog').oncancel=e=>{e.preventDefault();closeReception();};
$('reception-form').onsubmit=action(async()=>{
 const draft=receptionDraft;if(!draft||!isCurrent(draft.scope)||receptionBusy||!presentationDirty())return;
 receptionBusy=true;$('reception-form').inert=true;receptionStatus();
 try{
  const value=await api('reception-presentation',{settings:draft.settings,version:draft.version},{},draft.scope.account);
  if(receptionDraft===draft&&isCurrent(draft.scope)){
   receptionDraft={...value,scope:draft.scope,original:JSON.stringify(value.settings)};drawReception();$('reception-status').textContent='已保存并生效';
  }
 }catch(err){$('reception-status').textContent=err.message;throw err;}
 finally{receptionBusy=false;$('reception-form').inert=false;$('reception-save').disabled=!presentationDirty();}
});
let catalogueScope=null;
function attachmentTargets(list){return list.filter(r=>!['welcome','fallback'].includes(r.mode)&&!(r.receptionMode==='quick'&&r.intent==='Support'));}
$('catalogue-config').onclick=action(()=>{
 if(!account)throw Error('请先选择账号');
 const targets=attachmentTargets(rules);if(!targets.length)throw Error('请先添加常用接待模板');
 const root=$('catalogue-media');root.replaceChildren();
 for(const r of targets){
  const label=document.createElement('label');label.textContent=ruleTitle(r)+(catalogOnlyRule(r)?'':r.receptionMode==='quick'?' · 产品 PDF':r.steps?.length?' · 结束附件':' · 回复附件');
  const select=document.createElement('select');select.dataset.ruleId=r.id;fillMedia(select,r.receptionMode==='quick'?r.completionMediaId||r.mediaId||'':r.steps?.length?r.completionMediaId||'':r.mediaId||r.completionMediaId||'',r.receptionMode==='quick');label.append(select);root.append(label);
 }
 catalogueScope=snapshot();$('catalogue-dialog').showModal();
});
$('catalogue-cancel').onclick=()=>$('catalogue-dialog').close();
$('catalogue-form').onsubmit=action(async()=>{
 if(!catalogueScope||!isCurrent(catalogueScope))throw Error('账号已切换，请重新配置');
 if(ruleWritePending||ruleConflict)return;
 const choices=[...$('catalogue-media').querySelectorAll('select')].map(s=>({rule:rules.find(r=>r.id===s.dataset.ruleId),id:s.value}));
 if(choices.some(x=>!x.rule||x.id&&!mediaItems.some(m=>m.id===x.id)))throw Error('附件不存在，请重新选择');
 if(!confirm('保存当前附件及所有规则修改，立即生效？'))return;
 const scope=snapshot();for(const {rule:r,id} of choices){if(r.receptionMode==='quick'){r.completionMediaId=id;r.mediaId='';}else if(r.steps?.length)r.completionMediaId=id;else{r.mediaId=id;r.completionMediaId='';}}
 markRulesDirty();const submitted=JSON.stringify(rules);ruleWritePending=true;$('save').disabled=true;
 try{const result=await api('rules',{rules:JSON.parse(submitted),version:rulesVersion},{},scope.account);if(isCurrent(scope)){if(submitted===JSON.stringify(rules)){if(Array.isArray(result.rules))rules=result.rules;dirty=false;}rememberRuleVersion(result.version);$('catalogue-dialog').close();render();$('error').textContent='附件配置已保存并生效';}}catch(error){noteRuleWriteError(error);throw error;}finally{ruleWritePending=false;renderRuleSync();}
});
$('add').onclick=()=>{dirty=true;selectedRuleId=newId();localeEdit='';$('rule-search').value='';rules.push({id:selectedRuleId,intent:'',keywords:[],exclusions:[],steps:[],completion:'',level:'normal',handoff:false,priority:0,mode:'contains',reply:'',enabled:true});render();};
$('save').onclick=action(async()=>{
 if(ruleWritePending||ruleConflict)return;
 const scope=snapshot(),submitted=JSON.stringify(rules);ruleWritePending=true;renderRuleSync();
 try{
  const result=await api('rules',{rules:JSON.parse(submitted),version:rulesVersion},{},scope.account);
  if(!isCurrent(scope))return;
  const current=JSON.stringify(rules)===submitted;
  if(current){if(Array.isArray(result.rules))rules=result.rules;dirty=false;}
  rememberRuleVersion(result.version);render();$('error').textContent=current?'已保存并生效':'已保存提交的规则，之后的编辑未保存';
 }catch(error){noteRuleWriteError(error);throw error;}finally{ruleWritePending=false;renderRuleSync();}
});
function intentReason(reason){if(!reason)return '';
 if(reason.kind==='product_clarify')return '仅提及产品类别 · 等待明确需求';
 if(reason.kind==='ad_project'&&reason.intent!=='Purchase')return '广告客户说明工程用途 · 跟进设备清单';
 if(reason.kind==='handoff_correction')return '接管满 5 分钟 · 按明确的新需求纠正回复';
 if(reason.kind==='media_price')return '结合前一条图片或语音识别询价';
 if(reason.kind==='media_brand')return '结合前一条图片或语音识别贴牌需求';
 if(reason.kind==='project_scope')return '客户补充工程场景 · 转人工跟进';
 if(reason.kind==='device_status')return '结合前文设备信息识别故障 · 技术支持';
 if(reason.kind==='holiday_greeting')return '节日问候 · 礼貌回祝，不计入销售意向';
 if(reason.kind==='handoff_context'){
  const evidence={menu_revision:'客户改选，需确认',model_detail:'补充型号或规格',brand_confirmation:'确认贴牌需求',media_price:'图文或语音询价',media_brand:'补充贴牌需求',media_spec:'补充参数咨询',project_scope:'补充工程场景',device_status:'补充设备故障',quantity:'回复采购数量',status:'回复设备状态',symptom:'补充故障或求助',support_urgency:'继续催促技术支持',support_photo:'补充技术支持图片',equipment:'补充设备资料',purchase:'补充采购需求',repeat_order:'核对上次采购配置',origin:'确认生产来源',supplier:'咨询生产及供货',region:'补充业务地区',translation:'请求翻译上文',staff_menu:'回答人工发送的菜单',model_confirmation:'确认采购型号',staff_contact:'询问对接人联系方式',custom_order:'确认定制需求',compatibility:'补充兼容性要求',visit:'到访咨询',contractor_intro:'补充工程背景',licensing:'技术授权合作',service_offer:'第三方推广服务'};
  return '人工接管 · '+(evidence[reason.context]||'延续上文');
 }
 if(reason.kind==='integration')return '定制兼容性咨询 · 转人工';
 if(reason.kind==='ad_prefill')return '广告预填问句 · 等待客户选择';
 if(reason.kind==='licensing')return '技术授权合作 · 转人工';
 if(reason.kind==='visit')return '到访咨询 · 转人工';
 if(reason.kind==='service_offer')return '第三方推广服务 · 转人工';
 if(reason.kind==='language_preference')return '切换沟通语言';
 if(reason.kind==='match'||reason.kind==='switch')return (reason.kind==='switch'?'从 '+reason.from+' 切换 · 匹配：':'匹配：')+(reason.evidence||[]).map(e=>e.kind==='alias'?e.matched+' → '+e.keyword:e.keyword).join('、');if(reason.kind==='cloud_intent')return (reason.from?(reason.from===reason.intent?'BGE-M3 复核一致':'BGE-M3 从 '+reason.from+' 调整'):'BGE-M3 语义匹配')+(Number.isFinite(reason.semantic?.score)?' · 相似度 '+reason.semantic.score.toFixed(3)+' · 分差 '+reason.semantic.margin.toFixed(3):'');if(reason.kind==='conflict')return '意向冲突：'+(reason.candidates||[]).join('、');return ({device_fault:'设备操作或故障 · 技术支持',human_request:'客户要求转人工',buying_request:'设备采购或样机试用需求',ad_fault:'广告菜单收到故障描述 · 转人工',explicit_request:'明确需求 · 直接接待',email:'邮箱咨询',website:'官网咨询',location:'公司位置咨询',local_dealer:'当地代理匹配 · 按客户地区确认',post_attachment:'附件后简短回应 · 转人工',support_contact:'技术支持联系方式',support_no_reply:'技术支持未回复',special_followup:'特殊需求 · 待人工确认',project:'完整项目需求 · 转销售',product:'明确产品询问',catalogue_sales:'索取产品目录 · 进入采购',product_list:'多商品采购清单',acknowledgement:'礼貌确认 · 保留接待进度',peer_away_reply:'对方离线自动回复 · 未自动接待',contractor_intro:'安防从业背景 · 询问项目需求',contractor_project:'工程项目咨询 · 转销售跟进',intent_confirmation:'前后意图不同 · 等待确认',intent_confirmed:'客户已确认需求',confirmation_wait:'等待确认 · 未重复询问',confirmation_handoff:'需求仍不明确 · 转人工跟进',menu_handoff:'普通菜单 · BGE-M3 未确定可用选项 · 转人工跟进',ad_handoff:'广告菜单 · BGE-M3 未确定销售选项 · 转人工跟进',ad_choice:'广告客户 · 采购或代理确认',ad_wait:'等待客户说明需求 · 未重发菜单',ad_project:'广告客户 · 项目采购',ad_sales:'广告客户 · 进入销售流程',flow:'继续问答',selection:'目录选择',fallback:'默认规则',directory:'目录引导',image:'图片引导',media:'媒体引导',unmatched:'未匹配规则'}[reason.kind]||'');
}
$('rule-audit').onclick=action(async()=>{const saved=snapshot(),control=$('rule-audit');control.disabled=true;try{const result=await api('rule-audit',{rules});if(!isCurrent(saved))return;$('result').textContent=result.issues.length?result.issues.map(x=>x.kind==='keyword_overlap'?(x.alias?'同义词冲突：':'关键词重叠：')+x.keyword+' · '+x.rule+' / '+x.other+(x.priorityTie?' · 优先级相同':''):x.kind==='missing_locale'?x.rule+' · 缺少语言话术：'+x.languages.join('、'):x.rule+' · 未关联产品 PDF').join('\n')+(result.truncated?'\n仅显示前 200 项':''):'未发现常见关键词重叠、缺失话术或 PDF 配置问题（仍建议模拟真实咨询）。';}finally{control.disabled=false;}});
async function loadWA(view){
 const current=snapshot(),w=view?.whatsapp??await api('whatsapp');if(!isCurrent(current))return;
 archivedAccount=w.archived;
 const retired=w.kind==='history';
 $('account-editor-title').textContent=account?(w.label||'账号设置'):'新增账号';
 $('delete-account').hidden=!account;$('archive-account').hidden=!account||retired;
 $('account-lifecycle').hidden=!account;$('account-lifecycle').open=false;
 $('gateway-state').textContent=account?'读取中…':'';
 $('archive-account').textContent=w.archived?'启用账号':'停用账号';
 $('backup-panel').hidden=!account;$('backup-label').textContent=w.label||'未选择';
 $('backup-panel').open=false;
 $('portable-password').value='';$('portable-file').value='';
 $('wa-form').hidden=retired;$('retired-notice').hidden=!retired;
 $('gateway-controls').hidden=!account||retired||w.archived;
 $('native-hint').hidden=!!account;
 clearQR();
 $('network-mode').value=w.networkMode||'system';
 await loadProxyList(w.proxyProfile||'',view?{items:view.proxies}:undefined);if(!isCurrent(current))return;
 $('network-mode').disabled=!w.networkAvailable;$('network-url').value='';
 $('network-label').textContent=w.networkProxyLabel?'已保存：'+w.networkProxyLabel+'（留空保留）':'';
 $('network-result').textContent='';showNetworkFields();
 $('wa-label').value=w.label||'';$('wa-enabled').checked=w.enabled;
 $('reply-delay-min').value=w.replyDelay?.min??0;$('reply-delay-max').value=w.replyDelay?.max??0;
 $('wa-enabled').disabled=w.archived;
 await loadBackups(view?{items:view.backups}:undefined);if(!isCurrent(current))return;
 configSaved('account');
}
$('open-backups').onclick=()=>{
 tab('settings');settingsTab('maintenance');
 $('backup-panel').open=!!account;
 $('backup-center').scrollIntoView({block:'start'});
 if(account)$('backup-panel').querySelector('summary').focus({preventScroll:true});
};
let statsFlight=null;
const overviewIntentPeriods=Object.freeze({all:'全部时间',today:'今日','7d':'最近 7 天','30d':'最近 30 天'});
let overviewIntentPeriod='all';
function loadStats(){
 const scope=snapshot();
 if(statsFlight&&isCurrent(statsFlight.scope)){statsFlight.again=true;return statsFlight.promise;}
 const flight={scope,again:false,promise:null};statsFlight=flight;
 flight.promise=Promise.resolve().then(()=>readStats(scope)).finally(()=>{
  if(statsFlight!==flight)return;
  statsFlight=null;
  if(flight.again&&isCurrent(scope)&&activePanel()==='overview')scheduleRefresh();
 });
 return flight.promise;
}
async function readStats(currentAccount){
 if(!isCurrent(currentAccount))return;
 const requestedPeriod=overviewIntentPeriod;
 const {summary,stats:data,intentDistribution=null,dashboard=null}=await api('overview-view',undefined,{intentPeriod:requestedPeriod},currentAccount.account);if(!isCurrent(currentAccount)||requestedPeriod!==overviewIntentPeriod)return;
 const fingerprint=JSON.stringify([account,summary,data,intentDistribution,dashboard,requestedPeriod]);if(statsFingerprint===fingerprint)return;statsFingerprint=fingerprint;
 $('stats-account-label').textContent='当前账号：'+(accountChoices.find(a=>a.phone===account)?.label||'未选择');const overview=$('account-overview'),runtime=$('overview-runtime'),summaryKey=JSON.stringify([account,summary]);
 runtime.hidden=summary.accounts.length<2;
 if(runtime.hidden)runtime.open=false;
 if(overview.renderKey!==summaryKey){overview.replaceChildren();
 const grid=element('div','','metric-grid');
 const metrics=[['启用账号',summary.accounts.length],['扫码在线',summary.online],['未读消息',summary.unread],['连接异常',summary.errors]];
 for(const [label,value] of metrics){
  const card=element('div','','metric-card');
  card.append(element('span',label,'metric-label'),element('strong',Number(value??0).toLocaleString('zh-CN'),'metric-value'));
  grid.append(card);
 }
 overview.append(grid);
 const list=element('div','','account-list');
 if(!summary.accounts.length)list.append(element('p','暂无接入账号','muted'));
 for(const a of summary.accounts){const row=button('',action(async()=>{if(await choose(a.phone)){tab('inbox');}}),{cls:'account-row overview-account'});row.append(element('strong',a.label),element('span',connectionState(a.state),'muted'),element('small','未读 '+a.unread));row.setAttribute('aria-label','查看 '+a.label+' 的客户消息');list.append(row);}
 overview.append(list);overview.renderKey=summaryKey;}
 const box=$('stats'),periodKey=JSON.stringify([account,data,intentDistribution,dashboard,summary.accounts,requestedPeriod]);if(box.renderKey===periodKey)return;const restoreIntentFocus=document.activeElement?.id==='overview-intent-period';box.replaceChildren();
 if(dashboard){
  const kpis=element('div','','overview-kpis');
  for(const [label,value] of [['今日来信',data.today?.messages],['今日广告来信客户',data.today?.adCustomers],['当前未读消息',dashboard.unread]]){
   const card=element('div','','overview-kpi');
   card.append(element('span',label,'metric-label'),element('strong',Number(value??0).toLocaleString('zh-CN'),'metric-value'));kpis.append(card);
  }
  kpis.append(renderPendingCard(dashboard.pending,dashboard.pendingGroups));
  box.append(kpis);
 }
 const charts=element('div','','overview-charts');
 if(dashboard)charts.append(renderInboundTrend(dashboard.trend));
 charts.append(renderIntentDistribution(intentDistribution,requestedPeriod));box.append(charts);
 if(restoreIntentFocus)box.querySelector('#overview-intent-period')?.focus({preventScroll:true});
 box.append(element('h3','周期汇总','overview-period-heading'));
 const table=element('table');table.setAttribute('aria-label','周期汇总');
 const thead=element('thead'),head=element('tr');
 for(const label of ['周期','客户','广告来信客户','消息','自动回复','人工回复','异常']){const th=element('th',label);th.scope='col';head.append(th);}thead.append(head);table.append(thead);
 const body=element('tbody');
 for(const [key,label] of Object.entries({all:'总计',today:'今日',week:'本周',lastWeek:'上周',month:'本月',lastMonth:'上月'})){
  const d=data[key]||{},row=element('tr');row.append(element('td',label));
  for(const value of [d.customers,d.adCustomers,d.messages,d.automatic,d.manual,d.errors])row.append(element('td',Number(value||0).toLocaleString('zh-CN')));
  body.append(row);
 }table.append(body);
 const scroll=element('div','','period-scroll');scroll.tabIndex=0;scroll.append(table);box.append(scroll);
 box.renderKey=periodKey;
}
function renderPendingCard(count,groups){
 const open=action(async()=>{
  if(!canLeaveConversation())return;
  resetConversation();setInboxView(false);clearTimeout(searchTimer);
  resetCustomerFilters(true);$('pending-only').checked=true;
  tab('inbox');await loadInbox();
 });
 const card=button('',open,{cls:'overview-kpi pending-kpi'});
 const total=Number(count??0).toLocaleString('zh-CN');
 card.append(element('span','待跟进客户','metric-label'),element('strong',total,'metric-value'));
 let label='查看待跟进客户，共 '+total+' 位';
 if(groups){
  const detail=element('span','','followup-groups');
  for(const [key,name] of [['sales','销售'],['technical','技术'],['other','其他']]){
   const text=name+' '+Number(groups[key]??0).toLocaleString('zh-CN');
   detail.append(element('span',text));label+='，'+text;
  }
  card.append(detail);
 }
 card.title='已转人工且尚未检测到人工回复的客户，按当前意向分组。分组不代表实际分配。';
 card.setAttribute('aria-label',label);
 return card;
}
function renderInboundTrend(points){
 const panel=element('section','','overview-trend'),title=element('h3','最近 7 天来信');
 title.id='overview-trend-title';panel.setAttribute('aria-labelledby',title.id);
 const days=Array.isArray(points)?points.slice(0,7):[];
 if(!days.length){panel.append(title,element('p','暂无趋势数据','muted'));return panel;}
 const count=value=>Number.isSafeInteger(value)&&value>0?value:0;
 const format=n=>n.toLocaleString('zh-CN'),sum=days.reduce((a,d)=>a+count(d.messages),0);
 const heading=element('div','','overview-chart-heading'),total=element('strong',format(sum)+' 条','overview-trend-total'),detail=element('span','','overview-trend-detail');
 detail.setAttribute('aria-live','polite');heading.append(title,detail);panel.append(heading,total);
 const max=Math.max(1,...days.map(day=>count(day.messages))),bars=element('ul','','overview-trend-list');
 bars.setAttribute('role','list');
 const svg=(tag,attrs)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;};
 const stage=element('div','','overview-trend-stage'),targets=element('div','','overview-trend-targets');
 targets.setAttribute('aria-hidden','true');targets.style.gridTemplateColumns='repeat('+days.length+',minmax(0,1fr))';
 bars.style.gridTemplateColumns=targets.style.gridTemplateColumns;
 const plot=svg('svg',{viewBox:'0 0 700 112',preserveAspectRatio:'none','aria-hidden':'true',class:'overview-trend-plot'});
 const coordinates=days.map((day,i)=>[(i+.5)*700/days.length,104-90*count(day.messages)/max]),line=coordinates.map(x=>x.join(',')).join(' ');
 const defs=svg('defs',{}),gradient=svg('linearGradient',{id:'overview-inbound-fill',x1:0,y1:0,x2:0,y2:1});
 gradient.append(svg('stop',{offset:0,'stop-color':'var(--accent)','stop-opacity':'.16'}),svg('stop',{offset:1,'stop-color':'var(--accent)','stop-opacity':'.02'}));
 defs.append(gradient);plot.append(defs);
 for(const y of [14,44,74,104])plot.append(svg('line',{x1:0,y1:y,x2:700,y2:y,class:'overview-trend-baseline'}));
 plot.append(svg('polygon',{points:coordinates[0][0]+',104 '+line+' '+coordinates[coordinates.length-1][0]+',104',fill:'url(#overview-inbound-fill)'}));
 plot.append(svg('polyline',{points:line,pathLength:1,class:'overview-trend-line'}));
 const guide=svg('line',{x1:0,y1:12,x2:0,y2:104,class:'overview-trend-guide',visibility:'hidden'});
 const marker=svg('circle',{cx:0,cy:0,r:4,class:'overview-trend-marker',visibility:'hidden'});
 plot.append(guide,marker);stage.append(plot,targets);panel.append(stage);
 let active=-1;
 const selectDay=i=>{
  if(active===i)return;active=i;
  if(i<0){detail.textContent='';guide.setAttribute('visibility','hidden');marker.setAttribute('visibility','hidden');return;}
  const day=days[i],[x,y]=coordinates[i];detail.textContent=String(day.date)+' · '+format(count(day.messages))+' 条（北京时间）';
  for(const k of ['x1','x2'])guide.setAttribute(k,x);marker.setAttribute('cx',x);marker.setAttribute('cy',y);
  guide.setAttribute('visibility','visible');marker.setAttribute('visibility','visible');
 };
 stage.addEventListener('pointerleave',()=>selectDay(-1));
 for(const [i,day] of days.entries()){
  const n=count(day.messages),date=String(day.date),item=element('li','','overview-trend-day'),chip=element('button','','overview-trend-chip'),target=element('span');
  chip.type='button';chip.setAttribute('aria-label',date+'（北京时间）：'+n+' 条来信');
  chip.append(element('small',date.slice(5)),element('strong',format(n)));
  chip.addEventListener('pointerenter',()=>selectDay(i));chip.addEventListener('pointerleave',()=>{if(document.activeElement!==chip)selectDay(-1);});
  chip.addEventListener('focus',()=>selectDay(i));chip.addEventListener('blur',()=>selectDay(-1));chip.addEventListener('click',()=>selectDay(i));
  target.addEventListener('pointerenter',()=>selectDay(i));targets.append(target);item.append(chip);bars.append(item);
 }
 panel.append(bars);return panel;
}
function renderIntentDistribution(distribution,period='all'){
 const panel=element('section','','intent-distribution'),heading=element('div','','overview-chart-heading');
 panel.setAttribute('aria-labelledby','intent-distribution-title');
 const title=element('h3','客户意向');title.id='intent-distribution-title';heading.append(title);panel.append(heading);
 if(!distribution){panel.append(element('p','选择账号后查看客户意向分布。','muted'));return panel;}
 const picker=element('select','','overview-intent-period');picker.id='overview-intent-period';
 picker.setAttribute('aria-label','客户意向统计时间');picker.title='按北京时间筛选期间有来信的客户，按其当前意向统计';
 for(const [key,label] of Object.entries(overviewIntentPeriods)){const option=element('option',label);option.value=key;picker.append(option);}
 picker.value=period;picker.onchange=action(()=>{overviewIntentPeriod=picker.value;return loadStats();});heading.append(picker);
 const groups=[['purchase','购买'],['distributor','代理'],['oem','OEM/ODM'],['support','技术支持']];
 const rows=groups.map(([key,label])=>[key,label,Number.isSafeInteger(distribution[key])?Math.max(0,distribution[key]):0]);
 const total=rows.reduce((sum,[,,n])=>sum+n,0),ring=element('div','','intent-ring'),center=element('div','','intent-ring-center');
 let position=0;
 const wedges=rows.filter(([,,n])=>n>0).map(([key,,n])=>{const begin=position;position+=n;return 'var(--intent-'+key+') '+(100*begin/total)+'% '+(100*position/total)+'%';});
 if(wedges.length)ring.style.background='conic-gradient('+wedges.join(',')+')';
 ring.setAttribute('aria-hidden','true');
 center.append(element('strong',total.toLocaleString('zh-CN')),element('small','四类合计'));ring.append(center);panel.append(ring);
 const chart=element('ul','','intent-chart');chart.setAttribute('role','list');
 for(const [key,label,count] of rows){
  const item=element('li','','intent-chart-row'),dot=element('span','','intent-chart-dot intent-'+key);
  dot.setAttribute('aria-hidden','true');item.append(dot,element('span',label,'intent-chart-label'),element('strong',count.toLocaleString('zh-CN')+' 人','intent-chart-value'));chart.append(item);
 }
 panel.append(chart);return panel;
}
const messageState=s=>({sent:'已发送',pending:'待处理',handoff_wait:'等待人工回复',handoff_grouped:'已合并到提醒',cancelled:'已取消',retry_wait:'限流待重试',sending:'发送中',failed:'失败',uncertain:'结果未知',interrupted:'已中断',paused:'人工接管',disabled:'自动回复关闭',unmatched:'未匹配',peer_away_reply:'对方离线自动回复',cooldown:'重复消息',grouped:'连续来信合并',completed:'已完成',opted_out:'已退订',opted_in:'重新订阅',opted_out_hold:'已退订',expired:'超时',unsupported:'非文本消息',recognized:'已识别（未自动回复）',call_received:'来电已记录',history:'历史同步',device_sent:'其他设备发送',device_history:'其他设备历史'}[s]||s||'未知');
function originLabel(c){return c.source==='ad'?'广告客户':c.source==='post'?'帖子来源':'来源未知';}
function adLabel(c){return c.ad?[c.source==='post'?'帖子来信':'广告来信',c.ad.headline,c.ad.sourceApp,c.ad.sourceId?'ID '+c.ad.sourceId:''].filter(Boolean).join(' · '):'';}
function hasReplyDraft(){return !!($('manual-text').value.trim()||$('manual-media').value||$('manual-form').replyFiles?.items.length);}
function hasAccountUnsavedWork(){return dirty||presentationDirty()||hasReplyDraft()||logDirty||configDrafts.has('account');}
function hasUnsavedWork(){return hasAccountUnsavedWork()||configDrafts.size>0;}
function canLeaveConversation(){return !hasReplyDraft()||confirm('放弃未保存的回复草稿？');}
let conversationCopyEpoch=0,conversationRequest=0,inboxRecentFingerprint='';
function resetConversation(){cancelConversationCopy();$('manual-form').replyFiles?.clear();$('conversation').inert=false;conversationRequest++;inboxRecentFingerprint='';selectedCustomer='';chatFingerprint='';$('chat-history').chatRows=null;$('chat-history').replaceChildren();$('chat-history').scrollTop=0;$('manual-text').value='';$('manual-media').value='';$('conversation').hidden=true;$('inbox-workspace').classList.remove('has-conversation');for(const b of $('contacts').querySelectorAll('.contact-button'))b.setAttribute('aria-current','false');}
async function openConversation(phone){if(phone===selectedCustomer&&!$('conversation').hidden&&!$('conversation').inert)return;if(!canLeaveConversation())return;cancelConversationCopy();$('manual-form').replyFiles?.clear();resetPreview();conversationRequest++;chatFingerprint='';$('manual-text').value='';$('manual-media').value='';selectedCustomer=phone;$('conversation').inert=true;const current=snapshot(),pending=loadConversation(),request=conversationRequest;try{await pending;if(request===conversationRequest&&isCurrent(current)&&selectedCustomer===phone){$('conversation').inert=false;inboxFingerprint='';scheduleRefresh();}}catch(err){if(request===conversationRequest&&isCurrent(current)&&selectedCustomer===phone){resetConversation();inboxFingerprint='';scheduleRefresh();throw err;}}}
$('conversation-back').onclick=action(async()=>{if(!canLeaveConversation())return;resetConversation();inboxFingerprint='';await loadInbox();if($('inbox-workspace').classList.contains('show-recent'))$('show-recent').focus();else if(!globalThis.matchMedia?.('(pointer:coarse)')?.matches) $('customer-search').focus();});
let avatarRetryTimer=null;
function scheduleAvatarRetry(){
 if(avatarRetryTimer!==null)return;
 avatarRetryTimer=setTimeout(()=>{
  avatarRetryTimer=null;let pending=false;
  for(const box of document.querySelectorAll('.customer-avatar')){
   if(!box.avatarRetryAt||!box.retryAvatar)continue;
   if(document.visibilityState==='visible'&&avatarVisible(box)&&box.avatarRetryAt<=Date.now())box.retryAvatar();
   if(box.avatarRetryAt)pending=true;
  }
  if(pending)scheduleAvatarRetry();
 },30000);
}
function avatarVisible(box){
 if(!box.getClientRects().length)return false;
 const r=box.getBoundingClientRect(),parent=box.closest('#contacts,#messages'),bounds=parent?.getBoundingClientRect();
 return r.bottom>Math.max(0,bounds?.top||0)&&r.top<Math.min(window.innerHeight,bounds?.bottom??window.innerHeight);
}
function avatarRetryDelay(attempts){return attempts<=1?60000:attempts===2?330000:900000;}
function avatarElement(customer,scope){
 const box=element('span',Array.from(String((customer.display_name==='未命名客户'?'':customer.display_name||customer.name)||customer.number||'?').trim())[0]||'?','customer-avatar');
 box.classList.add('tone-'+(Array.from(String(customer.phone)).reduce((n,ch)=>(n*31+ch.charCodeAt(0))%5,0)));
 const url='/api/avatar?'+new URLSearchParams({account:scope,phone:customer.phone});let attempts=0;
 function load(){
  box.avatarRetryAt=0;attempts++;
  const image=document.createElement('img');image.alt='';image.loading='lazy';image.decoding='async';
  image.onload=()=>{box.classList.add('avatar-loaded');box.avatarRetryAt=0;};
  image.onerror=()=>{image.remove();box.classList.remove('avatar-loaded');box.avatarRetryAt=Date.now()+avatarRetryDelay(attempts);scheduleAvatarRetry();};
  image.src=attempts===1?url:url+'&retry='+Date.now();box.append(image);
 }
 box.retryAvatar=load;load();return box;
}
function inboxQuery(){return {q:$('customer-search').value,category:$('category-filter').value,level:$('level-filter').value,unread:$('unread-only').checked?'1':'0',pending:$('pending-only').checked?'1':'0',...($('customer-sort')?.value?{sort:$('customer-sort').value}:{}),...($('search-messages')?.checked?{scope:'messages'}:{}),page,recentPage:inboxQuery.recentPage||1,selected:selectedCustomer};}
let inboxFlight=null;
function loadInbox(){
 const scope=snapshot();
 if(inboxFlight&&isCurrent(inboxFlight.scope)){inboxFlight.again=true;return inboxFlight.promise;}
 const flight={scope,again:false,promise:null};inboxFlight=flight;
 flight.promise=readInbox(flight).catch(err=>{if(inboxFlight===flight&&isCurrent(scope))throw err;}).finally(()=>{
  if(inboxFlight!==flight)return;
  inboxFlight=null;
  if(flight.again&&isCurrent(scope))scheduleRefresh();
 });
 return flight.promise;
}
async function readInbox(flight){
 const scope=flight.scope,current=scope.account,query=inboxQuery();
  const data=await api('inbox-view',undefined,query,current);if(inboxFlight!==flight||!isCurrent(scope))return;
  if(JSON.stringify(query)!==JSON.stringify(inboxQuery())){flight.again=true;return;}
  const category=$('category-filter');if(Array.isArray(data.categories)){const key=JSON.stringify(data.categories);if(category.renderKey!==key){const selected=category.value;category.replaceChildren(new Option('全部分类',''),new Option('未分类','__unclassified__'));for(const row of data.categories)if(row.intent)category.add(new Option(row.intent+' ('+row.count+')',row.intent));if(selected&&![...category.options].some(o=>o.value===selected))category.add(new Option(selected,selected));category.value=selected;category.renderKey=key;}}
  if(page>1&&!data.contacts.length){page--;flight.again=true;return;}
  const filters=[query.category,query.level,query.sort,query.scope,query.unread==='1',query.pending==='1'].filter(Boolean).length;
  $('mobile-filters').textContent=filters?'筛选 · '+filters:'筛选';
  $('customer-page-count').textContent=data.contacts.length+' 位 / 本页';$('clear-customer-filters').disabled=!query.q&&!query.category&&!query.level&&query.unread!=='1'&&query.pending!=='1'&&!query.sort&&!query.scope;$('page-number').textContent='第 '+page+' 页';$('first-page').disabled=page<=1;$('prev-page').disabled=page<=1;$('next-page').disabled=page>=10000||!(data.hasMore??data.contacts.length===50);
  $('first-page').parentElement.classList.toggle('single-page',page===1&&$('next-page').disabled);
  $('counts').textContent='未读 '+data.unread.messages+' 条 · '+data.unread.customers+' 位客户';$('counts').title=data.counts.map(x=>messageState(x.state)+': '+x.total).join(' · ');$('inbox-empty').hidden=!!selectedCustomer||data.messages.length>0;$('recent-heading').hidden=!!selectedCustomer;$('contacts-empty').hidden=data.contacts.length>0;
  const rp=query.recentPage;if(!selectedCustomer&&rp>1&&!data.messages.length){inboxQuery.recentPage=rp-1;flight.again=true;return;}
  $('recent-pagination').hidden=!!selectedCustomer||(!data.messages.length&&rp===1);$('recent-page-count').textContent=data.messages.length+' 条 / 本页 · 按时间排序';$('recent-page-number').textContent='第 '+rp+' 页';$('recent-first').disabled=rp<=1;$('recent-prev').disabled=rp<=1;$('recent-next').disabled=rp>=10000||!data.recentHasMore;
  $('recent-pagination').classList.toggle('single-page',rp===1&&!data.recentHasMore);
  const visible=data.selectedContact?[data.selectedContact,...data.contacts]:data.contacts;
  const fingerprint=JSON.stringify([current,archivedAccount,query.selected,visible]);
  if(inboxFingerprint!==fingerprint){inboxFingerprint=fingerprint;const list=$('contacts'),focused=document.activeElement?.closest?.('.contact-button')?.dataset.phone,scroll=list.scrollTop;const previousRows=new Map([...list.children].map(row=>[row.querySelector('.contact-button')?.dataset.phone,row]));const nextRows=[];
  for(const c of visible){
   const key=JSON.stringify([current,c.phone,c.name,c.display_name,c.number,c.country,c.source,originLabel(c),c.intent,c.paused,c.opted_out,c.unread,c.pending_manual,c.pending_since,c.last_manual_at,c.level]);const previous=previousRows.get(c.phone);if(previous?.contactKey===key){previous.querySelector('.contact-button').setAttribute('aria-current',String(c.phone===selectedCustomer));previous.classList.toggle('pinned-contact',data.selectedContact?.phone===c.phone);nextRows.push(previous);continue;}
   const row=document.createElement('div');row.className='entry';row.contactKey=key;
   const b=document.createElement('button');b.className='contact-button';b.dataset.phone=c.phone;b.setAttribute('aria-current',String(c.phone===selectedCustomer));const avatarKey=JSON.stringify([current,c.phone,c.name,c.number]);const savedAvatar=previous?.avatarKey===avatarKey?previous.querySelector('.customer-avatar'):null;row.avatarKey=avatarKey;const heading=element('span','','contact-name-row');
   heading.append(element('span',c.display_name||c.name||'未命名客户','contact-name'));
   if(c.unread)heading.append(element('span',String(c.unread),'unread-count'));
   if(c.level==='high'||c.level==='medium')heading.append(element('span',levelNames[c.level],'contact-level'));
   b.append(savedAvatar||avatarElement(c,current),heading);
   const number=element('span','','contact-number-row'),numberText=element('small',c.number||(c.phone.startsWith('lid:')?'暂未获取号码':'+'+c.phone),'contact-number');numberText.title=numberText.textContent;number.append(numberText);
   if(c.source==='ad'){const ad=element('span','AD','contact-ad');ad.title='广告客户';ad.setAttribute('aria-label','广告客户');number.append(ad);}else if(c.source==='post'){const post=element('span','POST','contact-source');post.title='帖子来源';number.append(post);}
   b.append(number);
   const meta=element('span','','contact-meta'),country=element('span',c.country||'','contact-country'),intent=element('span',c.intent||'','contact-intent'),control=element('span',c.opted_out?'已退订':c.pending_manual?'待跟进':c.paused?(c.last_manual_at?'人工已回复':'已转人工'):'','contact-control-state');
   for(const field of [country,intent,control])field.title=field.textContent;if(c.pending_manual){control.title='待跟进 · 尚未检测到人工回复'+(c.pending_since?' · 最早待回复 '+beijingTime(c.pending_since):'');control.classList.add('pending-manual');}
   meta.append(country,intent,control);b.append(meta);b.title=[c.display_name||c.name,c.number,c.country,c.intent,c.source==='ad'?'广告客户':'',c.opted_out?'已退订':c.paused?'人工接管':''].filter(Boolean).join(' · ');b.onclick=action(()=>openConversation(c.phone));
   row.append(b);if(data.selectedContact?.phone===c.phone)row.classList.add('pinned-contact');nextRows.push(row);
  }
  const retained=new Set(nextRows);for(const row of list.children.length?[...list.children]:[])if(!retained.has(row))row.remove();let cursor=list.firstElementChild;for(const row of nextRows){if(row!==cursor)list.insertBefore(row,cursor);cursor=row.nextElementSibling;}
  if(focused){const target=[...list.querySelectorAll('.contact-button')].find(b=>b.dataset.phone===focused);if(target&&document.activeElement!==target)target.focus({preventScroll:true});}list.scrollTop=scroll;const selected=[...list.querySelectorAll('.contact-button')].find(b=>b.dataset.phone===selectedCustomer);if(selected&&(list.selectedPhone!==selectedCustomer)){selected.scrollIntoView?.({block:'nearest',inline:'nearest'});list.selectedPhone=selectedCustomer;}}
  const recentFingerprint=JSON.stringify([current,query.selected,rp,data.messages]);if(inboxRecentFingerprint!==recentFingerprint){inboxRecentFingerprint=recentFingerprint;const root=$('messages'),scroll=root.recentPage===rp?root.scrollTop:0;root.recentPage=rp;const previous=new Map([...root.children].map(row=>[row.dataset.messageId,row])),rows=[];if(!selectedCustomer)for(const m of data.messages){const key=JSON.stringify(m),old=previous.get(m.id);if(old?.recentKey===key){rows.push(old);continue;}const row=button('',action(()=>openConversation(m.phone)),{cls:'recent-message'});row.dataset.messageId=m.id;row.recentKey=key;const head=element('div','','recent-message-head');const avatarKey=JSON.stringify([current,m.phone,m.number,m.display_name]),avatar=old?.avatarKey===avatarKey?old.querySelector('.customer-avatar')||avatarElement(m,current):avatarElement(m,current);row.avatarKey=avatarKey;head.append(element('strong',m.display_name||m.name||m.number||'未命名客户'),element('small',beijingTime(m.received),'recent-time'));if(m.unread)head.append(element('span','','recent-unread'));const body=m.translation||m.body||({voice_call:'语音来电',video_call:'视频来电',audio:'语音消息',video:'视频消息',image:'图片消息'}[m.message_kind])||(m.attachment?'收到附件':'非文本消息');const content=element('div','','recent-content');content.append(head,element('span',body,'recent-body'),element('small',[m.country,m.source==='ad'?'广告客户':m.source==='post'?'帖子来源':'',m.translation?'中文译文':'',messageState(m.state)].filter(Boolean).join(' · '),'recent-meta'));row.append(avatar,content);row.title=[m.number,adLabel(m),m.body].filter(Boolean).join(' · ');rows.push(row);}const keep=new Set(rows);for(const node of [...root.children])if(!keep.has(node))node.remove();let cursor=root.firstElementChild;for(const row of rows){if(row!==cursor)root.insertBefore(row,cursor);cursor=row.nextElementSibling;}root.scrollTop=scroll;}
  if(selectedCustomer&&!$('conversation').inert)await loadConversation('refresh');

}
function conversationDecision(raw,state){
 try{const trace=JSON.parse(raw||'null');if(!trace||typeof trace.kind!=='string')return '';
  const detail=intentReason(trace),paused=state==='paused';
  if(paused&&trace.kind==='unmatched')return '';
  return detail?[typeof trace.intent==='string'?trace.intent:'',...detail.split(' · '),...(trace.quick?['直接接待']:[]),...(trace.quick||trace.kind==='support_no_reply'?[replyLanguages.find(([code])=>code===trace.language)?.[1]||trace.language||'']:[])].filter((label,index,all)=>label&&(!paused||label!=='直接接待')&&all.indexOf(label)===index).join(' · '):'';
 }catch{return '';}
}
// Preserve unchanged bubbles (including focus and a running retry button).
// Scope the cache to this account/customer/revision; never retain old handlers
// when a conversation is switched. Only the currently displayed rows are kept.
function patchChatHistory(history,scope,items,render){
 let previous=history.chatRows;
 if(!previous||previous.scope!==scope){history.replaceChildren();previous={scope,rows:new Map()};}
 const next=new Map();
 for(const item of items){
  const fingerprint=JSON.stringify(item),old=previous.rows.get(item.key),{receipt_level,...content}=item,contentKey=JSON.stringify(content);
  let node;
  if(old?.fingerprint===fingerprint)node=old.node;
  else if(item.kind==='outgoing'&&old?.contentKey===contentKey&&old.node.querySelector?.('.receipt-status')){
   node=old.node;updateChatReceipt(node.querySelector('.receipt-status'),item);
  }else node=render(item);
  next.set(item.key,{fingerprint,contentKey,node});
 }
 for(const [key,old] of previous.rows)if(next.get(key)?.node!==old.node)old.node.remove();
 let cursor=history.firstElementChild;
 for(const {node} of next.values()){
  if(node!==cursor)history.insertBefore(node,cursor);
  cursor=node.nextElementSibling;
 }
 history.chatRows={scope,rows:next};
}
const voiceNames={en:'英语',bn:'孟加拉语',ne:'尼泊尔语',gu:'古吉拉特语',hi:'印地语',ur:'乌尔都语',ar:'阿拉伯语',fr:'法语',es:'西班牙语',pt:'葡萄牙语'};
function voiceLanguagePicker(customer){
 const hint={BD:'bn',NP:'ne',PK:'ur'}[customer.region],globalLanguage=$('speech-language').value;
 const recommended=globalLanguage&&globalLanguage!=='auto'?globalLanguage:hint;
 const select=options(element('select'),[['','推荐'+(recommended?' · '+(voiceNames[recommended]||recommended):' · 自动')],['auto','自动检测'],...Object.entries(voiceNames)],'');
 select.setAttribute('aria-label','本条语音识别语言');select.className='voice-language';select.disabled=!/whisper/i.test($('speech-model').value);return select;
}
function showConfirmedAutoReply(m){return !!m.reply&&m.state==='sent';}
function chatInboundResult(m){
 const known={pending:'待接待',sending:'正在发送',paused:'人工接管 · 未自动回复',disabled:'未发送：自动回复已关闭',cooldown:'未发送：重复内容已拦截',peer_away_reply:'未发送：对方离线自动回复',opted_out:'未发送：客户已退订',opted_out_hold:'未发送：客户已退订',expired:'未发送：已超出接待时限',grouped:'本条未单独发送：已合并接待',failed:'发送失败',uncertain:'发送结果未知，请先核对手机端',interrupted:'发送中断，结果未知'};
 let status=Object.prototype.hasOwnProperty.call(known,m.state)?known[m.state]:'';
 if(m.state==='paused'){
  if(m.error==='其他设备已发送消息 · 自动回复已暂停')status='其他设备接管 · 未自动回复';
  else if(m.error&&m.error!=='人工接管中 · 未自动回复')status=m.error;
 }
 if(m.state==='unmatched'){
  let kind='';try{kind=JSON.parse(m.decision_trace||'null')?.kind;}catch{}
  if(['menu_wait','ad_wait','menu_followup'].includes(kind))status='未发送：等待客户说明需求';
  else if(kind==='acknowledgement'||kind==='language_preference')status='未发送：已保留接待进度';
  else if(kind==='unmatched'||!kind)status='未发送：未匹配接待规则';
 }
 return status;
}
function chatDeliveryDetail(m){
 const ms=n=>Number.isSafeInteger(n)&&n>=0;
 const seconds=n=>Number((n/1000).toFixed(1))+' 秒';
 const times=[ms(m.auto_delay_ms)?'计划延迟 '+seconds(m.auto_delay_ms):'',ms(m.auto_queue_ms)?'本地排队 '+seconds(m.auto_queue_ms):''].filter(Boolean);
 if(m.decision_trace)try{const trace=JSON.parse(m.decision_trace);if(trace.firstReview)times.push('首次回复与业务诉求可能不符 · 接管满 5 分钟复核');if(trace.reviewManual)times.push('业务与售后信号冲突 · 请人工复核');if(trace.recognizedIntent==='Catalog')times.push('客户索取目录 · 由采购流程接待');if(trace.recognizedIntent==='Commercial inquiry')times.push(trace.kind==='ad_project'&&trace.intent==='Purchase'?'项目合同咨询 · 由采购流程接待':'项目合同咨询 · 询问项目需求');if(trace.diagnostic)times.push(learningUI.diagnosis(trace.diagnostic));}catch{}
 if(!times.length)return null;
 const detail=element('details','','message-details');
 detail.append(element('summary','消息详情'),element('span',times.join(' · ')));
 return detail;
}
function compactChatTime(value,now=Date.now()){
 const full=beijingTime(value),today=beijingTime(now);
 if(full.length!==19)return full;
 if(full.slice(0,10)===today.slice(0,10))return full.slice(11,16);
 return full.slice(full.slice(0,4)===today.slice(0,4)?5:0,16);
}
function chatReceiptText(m,compact=false){
 const status=m.kind==='outgoing'?(m.receipt_level===2?'✓✓ 对方已读':m.receipt_level===1?'✓✓ 已送达':messageState(m.state)):'';
 const time=m.unknownSendTime?(m.state==='sent'?'发送时间未记录':''):compact?compactChatTime(m.time):beijingTime(m.time);
 return [status,time].filter(Boolean).join(' · ');
}
function updateChatReceipt(status,m){
 const compact=!!status.closest?.('.media-footer');
 status.textContent=chatReceiptText(m,compact);
 status.classList.toggle('receipt-read',m.receipt_level===2);
 if(compact){
  status.title=chatReceiptText(m);
  status.setAttribute('aria-label',status.title);
 }
}
function appendChatReceipt(el,m){
 const status=element('small','',m.kind==='outgoing'?'message-time receipt-status':'message-time');
 if(el.classList.contains('media-bubble')){
  const footer=element('div','','media-footer');
  if(m.kind==='outgoing'&&m.source){
   const source=element('small',m.source.replace(/^AutoMsg 人工发送 · /,'').replace(/^AutoMsg /,''),'media-sender');
   source.title=m.source;source.setAttribute('aria-label',m.source);
   if(!['device_sent','device_history'].includes(m.state)||m.receipt_level)footer.append(source);
  }
  footer.append(status);el.append(footer);
 }else el.append(status);
 updateChatReceipt(status,m);
}
// Limit both sides, preserving the source aspect ratio without cutting off a frame.
function visualWidth(width,height){
 if(!(width>0&&height>0))return 320;
 return Math.max(1,Math.min(320,width,Math.round(width*360/height)));
}
// Only follow a resizing thumbnail when already at the end. Keep the reading
// position when a thumbnail entirely above the viewport finishes loading.
function resizeChatMedia(panel,change){
 const history=panel.closest?.('#chat-history');
 if(!history||!history.clientHeight){change();return;}
 const {scrollHeight,scrollTop,clientHeight}=history;
 const follow=scrollHeight-scrollTop-clientHeight<36;
 const above=!follow&&panel.getBoundingClientRect().bottom<=history.getBoundingClientRect().top;
 change();
 if(follow)history.scrollTop=history.scrollHeight;
 else if(above)history.scrollTop=scrollTop+history.scrollHeight-scrollHeight;
 updateChatJump(history);
}
function inlineChatMedia(a,url){
 const declared=String(a.kind||'').replace(/Message$/i,'').toLowerCase(),mime=String(a.mime||'').toLowerCase(),kind=declared==='sticker'?'image':['image','audio','video'].includes(declared)?declared:/^(image|audio|video)\//.test(mime)?mime.split('/')[0]:/^(image|video|audio|sticker)Message$/i.test(a.name||'')?(String(a.name).replace(/Message$/i,'').toLowerCase()==='sticker'?'image':String(a.name).replace(/Message$/i,'').toLowerCase()):declared;
 if(!['image','audio','video'].includes(kind))return null;
 const visual=kind==='image'||kind==='video';
 const panel=element('div','',visual?'chat-media visual-media is-loading':'chat-media'),media=document.createElement(kind==='image'?'img':kind);
 const status=element('small','','media-load-status'),retry=button('重新加载',()=>{
  resizeChatMedia(panel,()=>{
   status.textContent='';retry.hidden=true;fallback.hidden=true;media.hidden=false;
   if(visual)panel.classList.add('is-loading');
   media.src=url+(url.includes('?')?'&':'?')+'retry='+Date.now();if(kind!=='image')media.load();
  });
 });
 retry.hidden=true;media.className='inline-'+kind;
 if(kind==='image'){media.loading='lazy';media.decoding='async';media.alt=a.caption||a.name||'图片';media.tabIndex=0;media.setAttribute('role','button');media.setAttribute('aria-label','点击放大图片');media.title='点击放大';const open=action(()=>previewFile(url,a.name||'图片'));media.onclick=open;media.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}};}else{media.controls=true;media.preload='metadata';if(kind==='video')media.playsInline=true;}
 const fallback=document.createElement('a');fallback.textContent='保存原文件';fallback.href=url.replace('&inline=1','');fallback.download=a.name||'attachment';fallback.hidden=true;
 const ready=()=>resizeChatMedia(panel,()=>{
  status.textContent='';retry.hidden=true;fallback.hidden=true;
  if(visual){
   const width=visualWidth(media.naturalWidth||media.videoWidth,media.naturalHeight||media.videoHeight);
   panel.closest('.media-bubble')?.style.setProperty('--visual-width',width+'px');
   panel.classList.remove('is-loading');
  }
 });
 media.addEventListener(kind==='image'?'load':'loadedmetadata',ready);
 media.addEventListener('error',()=>resizeChatMedia(panel,()=>{
  panel.classList.remove('is-loading');media.hidden=true;
  status.textContent='媒体暂不可用或浏览器不支持该格式';retry.hidden=false;fallback.hidden=false;
 }));
 media.src=url;panel.append(media,status,retry,fallback);return panel;
}
function chatDocument(a,url,mediaId){
 const card=element('div','','chat-document'),name=a.name||'附件';
 const ext=/\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toUpperCase();
 const pdf=a.mime==='application/pdf'||ext==='PDF';
 const badge=element('span',pdf?'PDF':ext||'文件','document-type');
 if(pdf)badge.classList.add('is-pdf');
 badge.setAttribute('aria-hidden','true');
 const details=element('div','','document-details');
 const title=element('span',name,'document-name');title.title=name;title.dir='auto';
 const bytes=Number(a.size||/^local:(\d+):/.exec(mediaId||'')?.[1]);
 const actions=element('div','','document-actions');
 if(bytes>0&&Number.isFinite(bytes))actions.append(element('small',bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.ceil(bytes/1024)+' KB'));
 if(pdf)actions.append(button('预览',action(()=>previewFile(url,name))));
 const download=document.createElement('a');
 download.href=url;download.download=name;download.textContent='下载';download.setAttribute('aria-label','下载 '+name);
 actions.append(download);details.append(title,actions);card.append(badge,details);return card;
}
function appendChatAttachment(el,m,a,url){
 const player=inlineChatMedia(a,url+'&inline=1');
 const visual=player?.classList.contains('visual-media');
 if(visual||!player){
  el.classList.add('media-bubble',visual?'visual-bubble':'document-bubble');
  // The sender belongs beside the timestamp. Keep incoming ad attribution intact.
  if(m.kind==='outgoing')el.querySelector('.ad-source')?.remove();
  for(const child of [...el.childNodes])if(child.nodeType===3)child.remove();
  el.append(player||chatDocument(a,url,m.mediaId));
  const body=m.kind==='incoming'?m.body:'';
  const lines=body?[body]:[];
  if(a.caption&&String(a.caption).trim()!==String(body||'').trim())lines.push(a.caption);
  for(const value of lines){
   const caption=element('div',value,'media-caption');caption.dir='auto';el.append(caption);
  }
 }else{
  if(!m.body&&m.kind==='incoming')for(const child of [...el.childNodes])if(child.nodeType===3)child.remove();
  el.append(player);
  if(a.caption&&(m.kind==='outgoing'||String(a.caption).trim()!==String(m.body||'').trim()))el.append(element('div',a.caption,'media-caption'));
 }
}
function renderChatBubble(m,{current,revision,phone,customer}){
 const el=document.createElement('div');el.className='bubble '+m.kind;el.textContent=m.text;
 if(m.source){const source=element('small',m.kind==='incoming'?m.source.split(' · ')[0]:m.source,'ad-source');source.title=m.source;el.prepend(source);}
  if(m.attachment){try{const a=JSON.parse(m.attachment);
   if(['voice_call','video_call'].includes(a.kind)){el.textContent=a.kind==='video_call'?'视频来电':'语音来电';}else{
    const id=m.kind==='outgoing'&&m.mediaId?.startsWith('local:')?'manual:'+m.id:m.id;
    appendChatAttachment(el,m,a,'/api/attachment?'+new URLSearchParams({account:current,id}));
    if(a.vision?.status==='ok'){const hint=[{product:'产品',technical_issue:'可能涉及售后',greeting:'节日贺卡',document:'文档或参数',unknown:'未知'}[a.vision.category]||'未知',a.vision.model,a.vision.description].filter(Boolean).join(' · ');el.append(element('small',(a.kind==='video'?'视频画面识别：':'图片识别：')+hint,'message-time'));}else if(a.vision?.status==='failed')el.append(element('small',a.kind==='video'?'视频画面识别未成功，请人工查看':'图片识别未成功，已按规则引导','message-time'));if(a.kind==='video'&&a.speech==='recognized')el.prepend(element('small','视频语音转文字','ad-source'));
    if(m.kind==='incoming'&&(a.kind==='audio'||a.kind==='video')){if(a.kind==='audio'){el.classList.add('voice-bubble');if(m.body&&m.translation){for(const child of [...el.childNodes])if(child.nodeType===3&&child.textContent===m.text)child.remove();const transcript=element('details','','voice-transcript');transcript.append(element('summary','原文转写'),element('div',m.body));el.append(transcript);}else el.prepend(element('small',m.body?'语音转文字':'语音消息','ad-source'));}const meta=a.speechRecognition;if(meta?.language){const names={en:'英语',bn:'孟加拉语',ne:'尼泊尔语',gu:'古吉拉特语',hi:'印地语',ur:'乌尔都语',ar:'阿拉伯语',fr:'法语',es:'西班牙语',pt:'葡萄牙语'};el.append(element('small','识别语言：'+(names[meta.language]||meta.language)+(typeof meta.confidence==='number'?' · '+Math.round(meta.confidence*100)+'%':''),'voice-meta'));if(typeof meta.confidence==='number'&&meta.confidence<0.55)el.append(element('small','语言识别置信度偏低，建议选择语音语言后重新识别','message-time'));}if(m.body&&a.kind==='audio'&&!archivedAccount&&$('speech-enabled').checked){const picker=voiceLanguagePicker(customer),tools=element('div','','voice-actions');const redo=button('重新识别',action(async()=>{if(redo.disabled||current!==account||revision!==accountRevision||phone!==selectedCustomer)return;if(configDrafts.has('speech'))throw Error('请先保存语音识别语言设置，再重新识别');if(!confirm('重新识别这条语音？成功后替换原转写，不会触发自动回复。'))return;redo.disabled=true;try{await api('speech-retranscribe',{phone,id:m.id,language:picker.value},{},current);if(current===account&&revision===accountRevision&&phone===selectedCustomer)await loadConversation();}finally{redo.disabled=false;}}));tools.append(picker,redo);el.append(tools);}else if(!m.body&&((m.state==='failed'&&String(m.error||'').startsWith('语音识别'))||['unsupported','expired'].includes(m.state)||['语音引导','视频引导'].includes(m.intent)&&['sent','cooldown'].includes(m.state))){const picker=voiceLanguagePicker(customer),tools=element('div','','voice-actions');const retry=button('重新识别',action(async()=>{if(retry.disabled||current!==account||revision!==accountRevision||phone!==selectedCustomer)return;retry.disabled=true;try{await api('speech-retry',{phone,id:m.id,language:picker.value},{},current);if(current===account&&revision===accountRevision&&phone===selectedCustomer){await loadConversation();$('error').textContent='已识别，请人工处理';}}finally{retry.disabled=false;}}));tools.append(picker,retry);el.append(tools);if(m.error)el.append(element('small',m.error,'message-time'));}}}}catch{if(!m.text)el.append(element('span','附件暂时无法显示','muted'));}}
  if(m.mediaId&&!m.mediaId.startsWith('local:')&&(m.kind==='outgoing'||m.state==='failed')){const asset=mediaItems.find(a=>a.id===m.mediaId);if(asset){
   const url='/api/media-file?'+new URLSearchParams({account:current,id:m.mediaId});
   if(m.kind==='outgoing'&&!m.attachment){
    const caption=m.text.startsWith('[附件] ')?m.text.split('\n').slice(1).join('\n'):m.text;
    appendChatAttachment(el,m,{...asset,caption},url);
   }else el.append(button('查看素材',action(()=>previewFile(url,asset.name))));
   if(m.state==='failed'&&!archivedAccount){el.append(button('选择附件补发',action(()=>{if(!isCurrent({account:current,revision})||selectedCustomer!==phone)return;const select=$('manual-media');if(!mediaItems.some(a=>a.id===m.mediaId))throw Error('素材不存在');const draft=$('manual-text'),previewText=m.kind==='incoming'?m.autoReply:m.text,caption=previewText.startsWith('[附件] ')?(previewText.includes('\n')?previewText.slice(previewText.indexOf('\n')+1):''):'';const files=$('manual-form').replyFiles;if($('manual-send').disabled)return;if((files?.items.length||draft.value&&draft.value!==caption||select.value&&select.value!==m.mediaId)&&!confirm('替换当前未发送的草稿？'))return;files?.clear();select.value=m.mediaId;draft.value=caption;draft.focus();})));}}else el.append(element('small','原素材不可用，请重新上传','message-time'));}
  if(m.kind==='outgoing'&&m.error)el.append(element('small',m.error,'message-time'));
  if(m.kind==='incoming'&&m.translation){const translated=element('div','','message-translation');translated.append(element('small','中文译文','translation-label'),element('div',m.translation));el.append(translated);}else if(m.kind==='incoming'&&m.body){if(['pending','manual_pending'].includes(m.translation_state)){el.append(element('small','正在翻译…','message-time'));}else if(m.translation_state==='same_language'&&(/\p{Script=Han}/u.test(m.body)||!/\p{L}/u.test(m.body))&&!/[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Thai}\p{Script=Hangul}]/u.test(m.body)){el.append(element('small','已是中文或无可翻译文字','message-time'));}else if(!archivedAccount){if(['failed','same_language'].includes(m.translation_state))el.append(element('small','未获得中文译文，保留原文','message-time'));const retry=button(['failed','same_language'].includes(m.translation_state)?'重新翻译':'翻译',action(async()=>{if(retry.disabled||current!==account||revision!==accountRevision||phone!==selectedCustomer)return;retry.disabled=true;try{await api('translation-message',{phone,id:m.id},{},current);if(current===account&&revision===accountRevision&&phone===selectedCustomer)await loadConversation();}finally{retry.disabled=false;}}));el.append(retry);}}const decision=m.kind==='incoming'?conversationDecision(m.decision_trace,m.state):'';if(decision)el.append(element('small',decision,'decision-trace'));if(m.kind==='incoming'){
 const result=chatInboundResult(m);if(result)el.append(element('small',result,'chat-send-outcome'));
 if(m.supportSuggestion){
  const suggestion=m.supportSuggestion;
  if(suggestion)el.append(button('填入建议话术',action(()=>{
   if(!isCurrent({account:current,revision})||selectedCustomer!==phone||$('manual-form').hidden)return;
   const draft=$('manual-text');
   if(draft.value&&draft.value!==suggestion&&!confirm('替换当前未发送的草稿？'))return;
   draft.value=suggestion;draft.focus();
  })));
 }
 if(m.error&&['failed','uncertain','interrupted'].includes(m.state)&&!el.textContent.endsWith(m.error))el.append(element('small',m.error,'message-time'));
 const detail=chatDeliveryDetail(m);if(detail)el.append(detail);
 if(m.body&&!archivedAccount&&!['pending','sending','opted_out','opted_in','opted_out_hold','call_received','peer_away_reply'].includes(m.state)){
  const mark=button('纠正意向',action(async()=>{
   if(!isCurrent({account:current,revision})||phone!==selectedCustomer)return;
   await learningUI.correct({phone,id:m.id,body:m.body,original:m.intent});
  }),{cls:'learn-correct'});
  if(detail)detail.append(mark);else el.append(mark);
 }
 }
  appendChatReceipt(el,m);return el;
}
async function loadConversation(older=false){
 const current=account,revision=accountRevision,phone=selectedCustomer;if(!phone)return;
 const historyScope=JSON.stringify([current,revision,phone]);
 if(loadConversation.historyScope!==historyScope){loadConversation.historyScope=historyScope;loadConversation.historyState={cursors:[''],index:0,q:'',next:''};loadConversation.navigation=null;}
 const prior=loadConversation.historyState;
 // Background refresh must not invalidate an in-flight user read or navigation.
 // Coalesce overlapping refreshes and request one trailing refresh instead.
 if(older==='refresh'&&loadConversation.reading?.scope===historyScope){loadConversation.reading.again=true;return;}
 if(loadConversation.navigation)return;
 let next={...prior,cursors:[...prior.cursors]},pageChanged=false;
 if(older===true){if(!prior.next)return;next.cursors=prior.cursors.slice(0,prior.index+1).concat(prior.next);next.index++;pageChanged=true;}
 else if(older==='newer'){if(!prior.index)return;next.index--;pageChanged=true;}
 else if(older==='latest'){next={cursors:[''],index:0,q:'',next:''};pageChanged=true;}
 else if(older==='search'){next={cursors:[''],index:0,q:$('history-search').value.trim().slice(0,200),next:''};pageChanged=true;}
 const request=++conversationRequest;
 const stillCurrent=()=>request===conversationRequest&&revision===accountRevision&&current===account&&phone===selectedCustomer;
 const pending=[...manualPendingIds].join(','),nav=pageChanged?{}:null;
 if(nav)loadConversation.navigation=nav;
 const reading={scope:historyScope,again:false};loadConversation.reading=reading;
 let data;
 try{data=await api('conversation',undefined,{phone,compact:'1',timeline:'1',...(next.cursors[next.index]?{cursor:next.cursors[next.index]}:{}),...(next.q?{q:next.q}:{}),...(pending?{pending}:{})},current);}
 finally{if(nav&&loadConversation.navigation===nav)loadConversation.navigation=null;if(loadConversation.reading===reading){loadConversation.reading=null;if(reading.again&&stillCurrent())scheduleRefresh();}}
 if(!stillCurrent())return;
 next.next=typeof data.nextCursor==='string'?data.nextCursor:'';loadConversation.historyState=next;
 const more=$('load-older-chat');if(more){more.hidden=!next.next;more.disabled=false;more.textContent='更早消息';more.onclick=action(()=>loadConversation(true));}
 const newer=$('load-newer-chat');if(newer){newer.hidden=!next.index;newer.onclick=action(()=>loadConversation('newer'));}
 const latest=$('return-latest-chat');if(latest){latest.hidden=!next.index&&!next.q;latest.onclick=action(()=>loadConversation('latest'));}
 const search=$('history-search');if(search&&(pageChanged||!search.historyScope||search.historyScope!==historyScope)){search.value=next.q;search.historyScope=historyScope;}
 const position=$('history-position');if(position)position.textContent=(next.q?'搜索结果 · ':'')+(next.index?'历史第 '+(next.index+1)+' 页':'最近消息');
 for(const b of $('contacts').querySelectorAll('.contact-button')){b.setAttribute('aria-current',String(b.dataset.phone===phone));if(b.dataset.phone===phone&&$('contacts').selectedPhone!==phone){b.scrollIntoView?.({block:'nearest',inline:'nearest'});$('contacts').selectedPhone=phone;}}
 $('conversation').hidden=false;$('conversation').inert=false;$('inbox-workspace').classList.add('has-conversation');$('inbox-empty').hidden=true;$('recent-heading').hidden=true;$('recent-pagination').hidden=true;if($('messages').childElementCount)$('messages').replaceChildren();$('conversation-title').textContent=(data.customer.display_name||data.customer.name||'未命名客户')+' · '+(data.customer.number||(phone.startsWith('lid:')?'暂未获取号码': '+'+phone));const attribution=$('customer-attribution');attribution.textContent=[data.customer.country||'国家未知',originLabel(data.customer),data.customer.ad?.headline].filter(Boolean).join(' · ');attribution.title=[attribution.textContent,data.customer.ad?.sourceApp,data.customer.ad?.sourceId?'ID '+data.customer.ad.sourceId:''].filter(Boolean).join(' · ');const takeover=$('conversation-takeover');takeover.textContent=data.customer.opted_out?'已退订':data.customer.paused?'恢复自动回复':'人工接管';takeover.disabled=!!data.customer.opted_out||archivedAccount;takeover.onclick=action(async()=>{takeover.disabled=true;try{await api('pause',{phone,paused:!data.customer.paused},{},current);if(current===account&&phone===selectedCustomer)await loadInbox();}finally{if(current===account&&phone===selectedCustomer)takeover.disabled=!!data.customer.opted_out||archivedAccount;}});
 const assignment=$('assign-customer');
 if(assignment){
  assignment.hidden=!Array.isArray(data.assignees);
  if(!assignment.hidden){
   assignment.disabled=archivedAccount;
   const names=data.assignees.join('、')||'未分配';
   assignment.textContent=names;
   assignment.title=names+' · '+(data.assignees.length?'重新分配或取消分配':'分配客户');
   assignment.setAttribute('aria-label',assignment.title);
  }
 }
 if(Array.isArray(data.categoryOptions)){
  const category=$('conversation-category'),label=data.customer.intent||'未分类',selected=data.customer.intent_manual?'manual:'+(data.customer.intent||''):'auto';
  const options=[...new Set([...data.categoryOptions,data.customer.intent].filter(Boolean))],key=JSON.stringify([current,phone,label,selected,options]);
  if(category.renderKey!==key){category.replaceChildren(new Option('自动 · '+label,'auto'),new Option('未分类 · 人工','manual:'));for(const intent of options)category.add(new Option(intent,'manual:'+intent));category.value=selected;category.renderKey=key;}
  category.disabled=archivedAccount||!!category.saving;category.onchange=action(async()=>{const value=category.value;if(category.saving||current!==account||revision!==accountRevision||phone!==selectedCustomer)return;category.saving=true;category.disabled=true;try{await api('customer-category',{phone,intent:value==='auto'?'':value.slice(7),manual:value!=='auto'},{},current);if(current===account&&revision===accountRevision&&phone===selectedCustomer)await loadInbox();}catch(error){category.value=selected;throw error;}finally{category.saving=false;category.disabled=archivedAccount;}});
 }
 const avatar=$('conversation-avatar');if(avatar.avatarKey!==current+':'+phone+':'+(data.customer.number||'')){avatar.avatarKey=current+':'+phone+':'+(data.customer.number||'');avatar.replaceChildren(avatarElement({...data.customer,phone},current));}
 const fingerprint=JSON.stringify([current,phone,data.inbound.map(({unread,...m})=>m),data.outgoing,data.customer.paused,data.customer.opted_out,archivedAccount]);
 if(chatFingerprint!==fingerprint){chatFingerprint=fingerprint;
 const history=$('chat-history'),scope=JSON.stringify([current,revision,phone]),atBottom=history.chatRows?.scope!==scope||history.scrollHeight-history.scrollTop-history.clientHeight<80,oldTop=history.scrollTop;const items=[];
 for(const m of data.inbound){items.push({key:'in:'+m.id,time:m.received,text:m.body||(m.attachment?'收到附件':'非文本消息'),kind:'incoming',supportSuggestion:!archivedAccount?m.support_suggested_reply:'',attachment:m.attachment,id:m.id,source:adLabel(m),body:m.body,state:m.state,error:m.error,intent:m.intent,decision_trace:m.decision_trace,auto_delay_ms:m.auto_delay_ms,auto_queue_ms:m.auto_queue_ms,autoReply:m.reply,mediaId:m.state==='failed'?m.reply_media_id||'':'',translation:m.translation,translation_state:m.translation_state});if(showConfirmedAutoReply(m))items.push({key:'auto:'+m.id,time:m.auto_sent_at||m.received+1,unknownSendTime:!m.auto_sent_at,text:m.reply,receipt_level:m.receipt_level,kind:'outgoing',source:'AutoMsg 自动回复',mediaId:m.reply_media_id||'',state:m.state,error:m.error});}
 for(const m of data.outgoing){let caption='';try{caption=JSON.parse(m.attachment||'null')?.caption||'';}catch{}items.push({key:'manual:'+m.id,id:m.id,time:m.created,text:m.attachment?'':m.body,receipt_level:m.receipt_level,body:caption,attachment:m.attachment||'',kind:'outgoing',source:m.state.startsWith('review_')?'AutoMsg 首次回复纠正':['device_sent','device_history'].includes(m.state)?'手机 / 其他设备':'AutoMsg 人工发送'+(m.sender?' · '+m.sender:''),mediaId:m.media_id||'',state:m.state.replace(/^review_/,''),error:m.error});}
 const context={current,revision,phone,customer:data.customer};
 patchChatHistory(history,scope,items.sort((a,b)=>a.time-b.time),m=>renderChatBubble(m,context));
 if(pageChanged||atBottom)history.scrollTop=history.scrollHeight;else history.scrollTop=oldTop;updateChatJump(history);}
 $('quick-select').customerContext={account:current,customer:data.customer};refreshQuickOptions();
 $('manual-form').hidden=!!data.customer.opted_out||archivedAccount;$('quick-select').disabled=$('manual-form').hidden;$('reply-hint').textContent=archivedAccount?'账号已停用':data.customer.opted_out?'客户已退订，需客户主动发送 START 或重新订阅。':data.awaitingFollowup?'附件已发送 · 等待客户回复，随后转人工。':data.customer.paused?(data.customer.pending_manual?(data.customer.last_manual_at?'仍待跟进':'已转人工 · 待跟进')+(data.followupHint?' · '+data.followupHint:'')+'。':data.customer.last_manual_at?'人工已回复 · '+beijingTime(data.customer.last_manual_at)+'。':'已转人工，尚未检测到人工回复。'):'发送人工消息将自动接管。';if(data.customer.paused&&!data.customer.opted_out&&data.customer.takeover_reason){const reason=({device:'手机 / 其他设备发送',manual:'手动接管',manual_send:'AutoMsg 人工发送',flow_complete:'接待流程结束',followup_complete:'附件后续回复结束',followup_expired:'附件等待超时',special_request:'特殊需求转人工',delivery_failed:'消息发送未确认或失败',uncertain:'发送状态异常'})[data.customer.takeover_reason];if(reason)$('reply-hint').textContent+=' 接管原因：'+reason+(data.customer.takeover_at?' · '+beijingTime(data.customer.takeover_at):'')+'。';}const recovered=recoverManualResults(current,phone,[...data.outgoing,...(data.pendingOutgoing||[])]);if(recovered.length){const last=recovered[0];$('reply-hint').textContent+=' 上次发送：'+messageState(last.state)+(['uncertain','interrupted','sent'].includes(last.state)?'。可在核对手机端后再次点击发送。':'。正在核对原请求。');}
 const acknowledge=$('ack-manual-results'),reviewed=recovered.filter(row=>row.phone===phone&&['sent','uncertain','interrupted'].includes(row.state));
 acknowledge.hidden=!reviewed.length;
 acknowledge.onclick=action(async()=>{
  if(!stillCurrent()||!reviewed.length)return;
  if(!confirm('请确认已核对这些发送记录。确认后相同内容将作为新请求发送，可能产生重复消息。继续？'))return;
  if(!stillCurrent())return;
  const count=acknowledgeManualResults(current,phone,reviewed);
  await loadConversation();$('error').textContent='已确认 '+count+' 条发送记录';
 });
 // Read receipts are secondary: a failed acknowledgement must not hide a loaded conversation or block recovery.
 if(document.visibilityState==='visible'&&!document.querySelector('[data-panel="inbox"]').hidden&&stillCurrent()){const ids=data.inbound.filter(m=>m.unread).map(m=>m.id);if(ids.length)try{for(let i=0;i<ids.length&&stillCurrent();i+=200)await api('read',{phone,ids:ids.slice(i,i+200)},{},current);}catch{/* Leave unread rows for the next normal refresh. */}}
}
function updateChatJump(history){const control=$('jump-latest-chat');if(control){const state=loadConversation.historyState;control.hidden=!state?.index&&!state?.q&&history.scrollHeight-history.scrollTop-history.clientHeight<80;}}
let searchTimer;
$('chat-history').addEventListener('scroll',()=>updateChatJump($('chat-history')),{passive:true});
$('jump-latest-chat').onclick=action(async()=>{const state=loadConversation.historyState;if(state?.index||state?.q){await loadConversation('latest');return;}const history=$('chat-history');history.scrollTop=history.scrollHeight;updateChatJump(history);});
$('history-search-form').onsubmit=action(async e=>{e?.preventDefault?.();await loadConversation('search');});
function setupContactLevelDisplay(){
 const toggle=$('show-contact-level'),key='automsg-show-contact-level';
 try{toggle.checked=localStorage.getItem(key)!=='0';}catch{}
 const apply=()=>$('contacts').classList.toggle('hide-contact-level',!toggle.checked);
 toggle.onchange=()=>{apply();try{localStorage.setItem(key,toggle.checked?'1':'0');}catch{}};
 apply();
}
setupContactLevelDisplay();
$('customer-search').oninput=()=>{page=1;$('contacts').scrollTop=0;clearTimeout(searchTimer);searchTimer=setTimeout(()=>loadInbox().catch(()=>{}),250);};
for(const id of ['category-filter','level-filter','unread-only','pending-only','customer-sort','search-messages'])$(id).onchange=action(async()=>{page=1;$('contacts').scrollTop=0;await loadInbox();});
function resetCustomerFilters(keepSort=false){
 $('customer-search').value='';$('category-filter').value='';$('level-filter').value='';
 $('unread-only').checked=false;$('pending-only').checked=false;if(!keepSort)$('customer-sort').value='';
 $('search-messages').checked=false;page=1;$('contacts').scrollTop=0;
}
$('clear-customer-filters').onclick=action(async()=>{clearTimeout(searchTimer);resetCustomerFilters();await loadInbox();});
async function changeCustomerPage(next){page=Math.max(1,Math.min(10000,next));$('contacts').scrollTop=0;await loadInbox();}
$('first-page').onclick=action(()=>changeCustomerPage(1));
$('prev-page').onclick=action(()=>changeCustomerPage(page-1));
$('next-page').onclick=action(()=>changeCustomerPage(page+1));
async function changeRecentPage(next){inboxQuery.recentPage=Math.max(1,Math.min(10000,next));await loadInbox();}
$('recent-first').onclick=action(()=>changeRecentPage(1));
$('recent-prev').onclick=action(()=>changeRecentPage((inboxQuery.recentPage||1)-1));
$('recent-next').onclick=action(()=>changeRecentPage((inboxQuery.recentPage||1)+1));
$('mobile-filters').onclick=()=>{
 const expanded=$('customer-options').classList.toggle('expanded');
 $('mobile-filters').setAttribute('aria-expanded',String(expanded));
};
function setInboxView(recent){$('inbox-workspace').classList.toggle('show-recent',recent);$('show-customers').setAttribute('aria-pressed',String(!recent));$('show-recent').setAttribute('aria-pressed',String(recent));}
$('show-customers').onclick=action(async()=>{setInboxView(false);await loadInbox();});
$('show-recent').onclick=action(async()=>{setInboxView(true);await loadInbox();});
function migrationSummary(data){
 const notices=[data.native?data.native+' 个内置扫码账号':'',data.vless?data.vless+' 个账号使用 VLESS，请安装 unzip 并核对出站网络':''].filter(Boolean);
 return [data.accounts+' 个账号',data.users+' 位用户',data.assignments+' 项授权',data.contacts+' 位客户',data.messages+' 条来信',data.outgoing+' 条人工或设备消息',data.unread+' 条未读',data.media+' 个素材',data.cache+' 个缓存文件','约 '+(data.bytes/1048576).toFixed(1)+' MB',...notices].join(' · ');
}
$('vps-inspect').onclick=action(async()=>{
 $('vps-summary').textContent=migrationSummary(await globalApi('vps-migration'));
});
$('vps-form').onsubmit=action(async()=>{
 const current=$('vps-admin-password').value,password=$('vps-password').value,includeSessions=$('vps-sessions').checked;
 if(password!==$('vps-confirm').value)throw Error('两次迁移密码不一致');
 if(password===current)throw Error('请单独设置迁移密码');
 const button=$('vps-export'),result=$('vps-result');
 if(button.disabled)return;
 button.disabled=true;$('vps-form').reset();result.textContent='正在生成整机快照并加密，请保持软件运行。';
 try{
  const response=await fetch('/api/vps-migration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({current,password,includeSessions})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'导出失败');
  $('vps-summary').textContent=migrationSummary(data.report);
  result.textContent='已保存 '+(data.bytes/1048576).toFixed(1)+' MB。已保留 '+data.report.paired+' 个扫码登录。'+data.report.held+' 条未完成任务在新端暂停，需人工核对。文件位置 '+data.file;
 }catch(error){result.textContent=error.message||'请检查本机 migrations 目录，确认文件是否已生成。';}
 finally{button.disabled=false;}
});
function downloadJson(name,value){downloadBlob(name,new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));}
$('export-customers').onclick=action(async()=>downloadJson('automsg-customers.json',await api('export-customers')));
$('export-rules').onclick=()=>downloadJson('automsg-rules.json',{rules});
$('import-rules').onclick=()=>$('rule-file').click();
$('rule-file').onchange=action(async()=>{const current=snapshot(),file=$('rule-file').files[0];if(!file)return;try{if(file.size>1024*1024)throw Error('规则文件过大');const value=JSON.parse(await file.text());if(!isCurrent(current))return;const validated=await api('validate-rules',{rules:value.rules});if(!isCurrent(current))return;if(!confirm('替换当前编辑中的规则？保存后才生效。'))return;rules=validated.rules;localeEdit='';expandedStep=null;advancedRuleId='';advancedRuleOpen=false;dirty=true;render();}finally{$('rule-file').value='';}});
let diagnosticsRequest=0;
async function loadDiagnostics(){const current=snapshot(),request=++diagnosticsRequest,r=await api('diagnostics',undefined,{},current.account);if(!isCurrent(current)||request!==diagnosticsRequest)return;const box=$('diagnostics');box.replaceChildren();for(const row of r.rows){const el=document.createElement('p');el.textContent=beijingTime(row.time)+' · '+row.source+' · '+row.state+' · '+row.error;box.append(el);}if(!r.rows.length)box.textContent='暂无异常';const failures=$('notification-failures');failures.replaceChildren();for(const row of r.notificationFailures||[]){const line=element('div','','settings-actions');line.append(element('span',beijingTime(row.received)+' · '+(row.destination==='secondary'?'Webhook 2':'Webhook 1')+' · '+messageState(row.state)+' · '+row.error));if(row.canRetry){const retry=button('补发',action(async()=>{if(!isCurrent(current)||!confirm('确认重新发送这条已明确失败的通知？'))return;retry.disabled=true;try{await api('notification-retry',{id:row.message_id,destination:row.destination||'primary'},{},current.account);if(isCurrent(current))await loadDiagnostics();}finally{retry.disabled=false;}}));line.append(retry);}failures.append(line);}if(!failures.childElementCount)failures.textContent='暂无失败或待核对通知';const corrections=$('intent-corrections');corrections.replaceChildren();const audit=r.corrections||{rows:[],totals:[]};if(audit.totals.length)corrections.append(element('p','纠正次数：'+audit.totals.map(x=>({ai:'AI',local:'本地规则',unknown:'未确认来源'}[x.source]||x.source)+' '+x.count).join(' · '),'muted'));for(const row of audit.rows)corrections.append(element('p',[beijingTime(row.time),row.predicted+' → '+row.corrected,({ai:'AI',local:'本地规则',unknown:'未确认来源'}[row.source]||row.source),row.language,Number.isFinite(row.score)?'相似度 '+row.score:''].filter(Boolean).join(' · ')));if(audit.suggestions?.length){const group=element('div','','correction-suggestions');group.append(element('strong','重复误判 · 建议人工复核'),element('p','仅按现有纠正记录汇总；不代表分类准确率，不自动修改规则。','muted'));for(const item of audit.suggestions){const hint=item.source==='ai'?'检查意向示例与分差；用模拟接待复测':item.source==='local'?'检查关键词、排除词和优先级；用模拟接待复测':'先核对误判来源，再调整规则';group.append(element('p',item.predicted+' → '+item.corrected+' · '+item.count+' 次'+(item.language?' · '+item.language:'')+' · '+hint));}corrections.prepend(group);}if(!audit.rows.length)corrections.textContent='暂无自动分类纠正记录';const tasks=$('task-diagnostics');tasks.replaceChildren();const names={reception:'接待处理',intent:'智能意向识别',speech:'语音识别',vision:'画面识别',translation:'翻译',delivery:'发送回复',webhook:'Webhook'};for(const row of r.tasks||[]){const el=document.createElement('p');el.textContent=[beijingTime(row.time),names[row.stage]||row.stage,messageState(row.state),row.duration_ms+' ms',row.detail,'消息 '+row.event_id].filter(Boolean).join(' · ');tasks.append(el);}if(!tasks.childElementCount)tasks.textContent='暂无任务记录';}
$('refresh-logs').onclick=action(loadDiagnostics);
// A draft uses local File objects. No upload, account-wide media write or send
// occurs until the operator submits the form.
function bindReplyFiles(){
 const form=$('manual-form'),pane=$('conversation'),picker=$('manual-files'),pick=$('pick-reply-files');
 const tray=$('reply-files'),list=$('reply-file-list'),status=$('reply-file-status'),library=$('manual-media'),input=$('manual-text');
 const items=[],limit=9;
 let pickerScope=null,busy=false,progress='';
 const available=()=>!!(account&&selectedCustomer&&!archivedAccount&&activePanel()==='inbox'&&!$('dashboard').hidden&&!pane.hidden&&!pane.inert&&!form.hidden&&!form.inert&&!document.querySelector('dialog[open]'));
 const current=item=>!!item&&isCurrent(item.scope)&&selectedCustomer===item.phone&&available();
 function prepare(file){
  const fallback={'image/png':'截图.png','image/jpeg':'图片.jpg','application/pdf':'文档.pdf','video/mp4':'视频.mp4'};
  let name=(file.name||fallback[file.type]||'').replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'_').trim();
  if(!name.includes('.')&&fallback[file.type])name+=fallback[file.type].slice(-4);
  const ext=/\.(jpe?g|png|pdf|mp4|docx?|xlsx?|pptx?|txt|csv)$/i.exec(name)?.[1].toLowerCase();
  if(!ext)throw Error('支持 JPG、PNG、PDF、MP4、Word、Excel、PowerPoint、TXT 和 CSV 文件');
  if(!file.size)throw Error('不能发送空文件或文件夹');
  const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',pdf:'application/pdf',mp4:'video/mp4'}[ext];
  const image=mime?.startsWith('image/'),max=image?5:16;
  if(file.size>max*1048576)throw Error(name+' 超过 '+max+' MB 上限');
  if(name.length>120)name=Array.from(name.slice(0,-ext.length-1)).reduce((s,ch)=>s.length+ch.length<=119-ext.length?s+ch:s,'')+'.'+ext;
  const blob=mime&&file.type!==mime?file.slice(0,file.size,mime):file;
  return {blob,name,ext,image,preview:!!mime,key:'local:'+file.size+':'+name,scope:snapshot(),phone:selectedCustomer};
 }
 function update(){
  const n=items.length;
  tray.hidden=!n;library.disabled=!!n||busy;pick.disabled=busy||n>=limit;
  input.placeholder=n?'添加说明（可选）':'输入回复，或粘贴截图、拖入文件';
  status.textContent=!n?'':progress||(n>1?n+' 份文件 · 说明随第一份发送':'待发送')+' · '+input.value.length+'/1024';
 }
 function remove(item){
  const i=items.indexOf(item);if(i<0)return;
  items.splice(i,1);item.row.remove();if(item.url)URL.revokeObjectURL(item.url);update();
 }
 function clear(){
  pickerScope=null;picker.value='';pane.classList.remove('file-drop');
  for(const item of [...items])remove(item);
  progress='';update();
 }
 function append(item){
  const {name,ext,blob}=item;
  const row=item.row=element('div','','reply-file');
  const show=element(item.preview?'button':'div','','reply-file-open');show.title=name;
  if(item.preview){show.type='button';show.setAttribute('aria-label','预览 '+name);show.onclick=action(()=>{if(current(item)&&items.includes(item))return previewFile(blob,name);});}
  if(item.image){
   const img=element('img');img.src=item.url=URL.createObjectURL(blob);img.alt='';img.draggable=false;show.append(img);
  }else show.append(element('span',ext.toUpperCase(),'reply-file-icon'));
  const caption=element('span','','reply-file-caption'),size=blob.size>=1048576?(blob.size/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(blob.size/1024))+' KB';
  caption.append(element('span',name),element('small',size));show.append(caption);
  const cancel=item.cancel=button('×',()=>{if(!busy){remove(item);input.focus();}},{cls:'reply-file-remove'});
  cancel.setAttribute('aria-label','移除 '+name);cancel.title='移除附件';
  row.append(show,cancel);list.append(row);items.push(item);
 }
 function add(files){
  if(!available()||!files?.length)return;
  if(busy||$('manual-send').disabled)throw Error('请等当前消息发送完成后再添加文件');
  if(items.length+files.length>limit)throw Error('每次最多添加 9 份文件');
  const next=Array.from(files,prepare);
  if(library.value&&!confirm('用所选文件替换当前的素材库附件？'))return;
  library.value='';next.forEach(append);update();list.scrollLeft=list.scrollWidth;
  if(!globalThis.matchMedia?.('(pointer:coarse)')?.matches)input.focus();
 }
 function accept(files){
  try{$('error').textContent='';add(files);}catch(err){$('error').textContent=err.message;}
 }
 pick.onclick=()=>{if(available()&&!busy){pickerScope={scope:snapshot(),phone:selectedCustomer};picker.value='';picker.click();}};
 picker.onchange=()=>{try{if(current(pickerScope))accept(picker.files);}finally{pickerScope=null;picker.value='';}};
 input.addEventListener('input',update);
 const fileDrag=e=>activePanel()==='inbox'&&(Array.from(e.dataTransfer?.types||[]).includes('Files')||!!e.dataTransfer?.files?.length);
 const canDrop=e=>available()&&pane.contains(e.target)&&!busy&&!$('manual-send').disabled;
 document.addEventListener('dragover',e=>{
  if(!fileDrag(e))return;
  e.preventDefault();const ok=canDrop(e);pane.classList.toggle('file-drop',ok);e.dataTransfer.dropEffect=ok?'copy':'none';
 });
 const unmark=()=>pane.classList.remove('file-drop');
 document.addEventListener('dragleave',e=>{if(!e.relatedTarget||!pane.contains(e.relatedTarget))unmark();});
 document.addEventListener('dragend',unmark);
 document.addEventListener('drop',e=>{
  unmark();if(!fileDrag(e))return;
  e.preventDefault();if(canDrop(e))accept(e.dataTransfer.files);
 });
 document.addEventListener('paste',e=>{
  // After selecting a customer, keyboard focus may still be on the contact button.
  if(e.defaultPrevented||!available()||e.target!==input&&(e.target.isContentEditable||e.target.closest?.('input,textarea,select')))return;
  const data=e.clipboardData;
  const files=data?.files?.length?data.files:Array.from(data?.items||[]).filter(i=>i.kind==='file').map(i=>i.getAsFile()).filter(Boolean);
  if(files.length){e.preventDefault();accept(files);}
 });
 function sending(label){
  progress=label;busy=!!label;
  for(const item of items)item.cancel.disabled=busy;
  update();
 }
 return {items,clear,remove,sending,current};
}
$('manual-form').replyFiles=bindReplyFiles();
// Keep an outstanding request ID across transient browser/network failures and account switches.
const manualRequests=new Map(),manualReviewed=new Map(),manualTerminal=new Map(),manualPendingIds=new Set(),manualStorageKey='automsg.pendingManualIds.v1';
try{const saved=JSON.parse(sessionStorage.getItem(manualStorageKey)||'[]');if(Array.isArray(saved))for(const id of saved.slice(0,64))if(typeof id==='string'&&/^[a-f0-9]{32}$/.test(id))manualPendingIds.add(id);}catch{}
function updateManualRecoveryControl(){const control=$('manual-reconcile');if(control){control.hidden=manualPendingIds.size===0;control.textContent='核对待确认发送 ('+manualPendingIds.size+')';}}
function persistManualIds(){try{sessionStorage.setItem(manualStorageKey,JSON.stringify([...manualPendingIds]));}catch{}updateManualRecoveryControl();}
updateManualRecoveryControl();
function releaseMissingManualIds(requested,released){
 const allowed=new Set(requested);let count=0;
 if(!Array.isArray(released))throw Error('发送核对响应异常');
 for(const id of new Set(released)){
  if(!allowed.has(id)||!manualPendingIds.has(id))continue;
  const key=[...manualRequests].find(([,value])=>value===id)?.[0];
  forgetManualRequest(key,id);count++;
 }
 return count;
}
$('manual-reconcile').onclick=action(async()=>{
 const control=$('manual-reconcile');if(control.disabled||!manualPendingIds.size)return;
 if(!confirm('核对所有账号的待确认发送编号。数据库中不存在的旧请求将被取消，已记录的发送仍保留。此操作不会发送消息。继续？'))return;
 const ids=[...manualPendingIds];control.disabled=true;
 try{
  const result=await globalApi('manual-reconcile',{ids});
  const count=releaseMissingManualIds(ids,result.released);
  $('error').textContent='已解除 '+count+' 条未记录请求；已记录的发送仍需在对应客户会话核对。';
 }finally{control.disabled=false;updateManualRecoveryControl();}
});
function clearManualRequests(){manualRequests.clear();manualReviewed.clear();manualTerminal.clear();manualPendingIds.clear();persistManualIds();}
function forgetManualRequest(key,id){if(manualRequests.get(key)===id)manualRequests.delete(key);manualReviewed.delete(id);manualTerminal.delete(id);manualPendingIds.delete(id);persistManualIds();}
function manualRequest(scope,phone,text,mediaId){
 const key=JSON.stringify([scope,phone,text,mediaId]);let id=manualRequests.get(key);
 if(!id){if(manualPendingIds.size>=64)throw Error('待确认发送已达上限，请点击“核对待确认发送”，并在对应客户会话核对已有记录。');id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');manualRequests.set(key,id);manualPendingIds.add(id);persistManualIds();}
 return {key,id};
}
function manualResultKey(scope,phone,row){
 const mediaId=row.media_id||'',body=row.body||'',text=mediaId?(body.includes('\n')?body.slice(body.indexOf('\n')+1):''):body;
 return JSON.stringify([scope,phone,text,mediaId]);
}
function acknowledgeManualResults(scope,phone,rows){
 let count=0;
 for(const row of rows){
  if(!manualPendingIds.has(row.id)||row.phone!==phone||!['sent','uncertain','interrupted'].includes(row.state))continue;
  const key=manualResultKey(scope,phone,row);
  if(manualRequests.get(key)!==row.id&&manualReviewed.get(row.id)!==key)continue;
  forgetManualRequest(key,row.id);count++;
 }
 return count;
}
function recoverManualResults(scope,phone,outgoing){
 const recovered=[],seen=new Set();
 for(const row of outgoing){
  if(seen.has(row.id)||!manualPendingIds.has(row.id)||row.phone!==phone)continue;
  seen.add(row.id);
  const key=manualResultKey(scope,phone,row);
  // A known local request or reviewed row cannot move between accounts or customers.
  const known=manualReviewed.get(row.id)||[...manualRequests].find(([,id])=>id===row.id)?.[0];if(known&&known!==key)continue;
  if(row.state==='failed'){forgetManualRequest(key,row.id);continue;}
  manualReviewed.set(row.id,key);
  if(['sent','uncertain','interrupted'].includes(row.state))manualTerminal.set(row.id,row.state);else manualTerminal.delete(row.id);
  if(!manualRequests.has(key))manualRequests.set(key,row.id);
  recovered.push(row);
 }
 return recovered;
}
async function sendManualPart(current,phone,text,mediaId,item,stillCurrent){
 const identity=item?item.key:mediaId;
 let {key,id}=manualRequest(current,phone,text,identity);
 const terminal=manualTerminal.get(id);
 if(terminal){
  if(!confirm(terminal==='sent'?'这条消息已发送。确认再发送一次？':'上次发送结果未确认。请先查看手机端，如果客户未收到，点击确定重新发送。若已收到可能产生重复消息。'))return;
  if(!stillCurrent())return;
  forgetManualRequest(key,id);({key,id}=manualRequest(current,phone,text,identity));
 }
 const message={phone,text,id,takeover:true};
 let payload;
 if(item){
  payload=new FormData();
  payload.append('message',JSON.stringify({...message,name:item.name}));
  payload.append('file',item.blob,'attachment');
 }else payload={...message,mediaId};
 let r;
 try{r=await api('reply',payload,{},current);}
 catch(err){
  if(err.replyRejected){forgetManualRequest(key,id);throw err;}
  throw Error('发送未确认：'+err.message+'。再次点击将沿用原请求编号。');
 }
 if(r.state==='sent'||r.state==='failed')forgetManualRequest(key,id);
 else if(['uncertain','interrupted'].includes(r.state)&&manualPendingIds.has(id))manualTerminal.set(id,r.state);
 return r;
}
$('manual-form').onsubmit=action(async()=>{
 const form=$('manual-form'),b=form.querySelector('button[type="submit"]'),queue=form.replyFiles;
 const draft=$('manual-text').value,phone=selectedCustomer,current=account,revision=accountRevision,mediaId=$('manual-media').value;
 const files=queue?.items.slice()||[],total=files.length;
 if(!phone||b.disabled||form.hidden||form.inert||(!draft.trim()&&!mediaId&&!total))return;
 if(total&&mediaId)throw Error('请在本地文件和素材库中选择一种附件');
 if((total||mediaId)&&draft.length>1024)throw Error('附件说明最多 1024 个字符，请缩短说明后发送');
 const stillCurrent=()=>current===account&&revision===accountRevision&&phone===selectedCustomer;
 b.disabled=true;
 try{
  for(const [index,item] of (total?files:[null]).entries()){
   if(!stillCurrent()||item&&(!queue.current(item)||queue.items[0]!==item))return;
   const text=index===0?draft:'';
   if(item)queue.sending('正在发送 '+(index+1)+' / '+total+' · '+item.name);
   const r=await sendManualPart(current,phone,text,mediaId,item,stillCurrent);
   if(!r||!stillCurrent())return;
   if(item&&!queue.items.includes(item))return;
   if(r.state==='sent'&&$('manual-text').value===text&&$('manual-media').value===mediaId){
    $('manual-text').value='';$('manual-media').value='';
   }
   if(item&&r.state==='sent')queue.remove(item);
   if(r.state!=='sent'){
    $('error').textContent=r.state==='failed'?(r.error||'发送失败，可重新尝试'):'发送状态：'+messageState(r.state)+(['uncertain','interrupted'].includes(r.state)?'。若手机端未收到，再次点击发送即可确认重发。':'。再次点击将核对原请求。');
    break;
   }
   if(index+1>=total)$('error').textContent=total>1?'已发送 '+total+' 份文件':'已发送';
  }
  if(stillCurrent())await loadConversation();
 }finally{b.disabled=false;if(total)queue.sending('');}
});
$('check-account').onclick=action(async()=>{const current=snapshot(),control=$('check-account');if(control.disabled)return;control.disabled=true;try{const r=await api('account-check',{});if(!isCurrent(current))return;$('connection-result').textContent=r.ok?'连接正常 · '+r.name+' '+r.number:'连接状态 · '+connectionState(r.state||r.status||'网络异常');}finally{control.disabled=false;}});
$('self-password').onclick=()=>$('self-dialog').showModal();
$('self-cancel').onclick=()=>$('self-dialog').close();
$('self-dialog').onclose=()=>{$('self-form').reset();$('self-error').textContent='';};
$('self-dialog').oncancel=e=>{if($('self-save').disabled)e.preventDefault();};
$('self-form').onsubmit=async e=>{
 e.preventDefault();
 if($('self-save').disabled)return;
 const current=$('self-current').value,password=$('self-new').value,error=$('self-error');
 if(!password.trim()){error.textContent='新密码不能为空';return;}
 if(password===current){error.textContent='新密码不能与当前密码相同';return;}
 if(password!==$('self-confirm').value){error.textContent='两次输入的新密码不一致';return;}
 if(hasUnsavedWork()&&!confirm('修改密码将退出登录，未保存的回复草稿会丢失，继续？'))return;
 error.textContent='';
 $('self-save').disabled=$('self-cancel').disabled=true;
 try{
  await globalApi('password',{current,password});
  $('self-form').reset();clearManualRequests();account='';dirty=false;location.reload();
 }catch(err){error.textContent=err.message;}
 finally{$('self-save').disabled=$('self-cancel').disabled=false;}
};
$('wa-form').onsubmit=action(async()=>{const form=$('wa-form');if(form.inert)return;if((dirty||hasReplyDraft())&&!confirm('保存账号配置需要重新加载账号，未保存的规则或回复草稿将丢失，继续？'))return;const current=snapshot();const payload={kind:'native',...getFields(accountFields)},min=$('reply-delay-min').valueAsNumber,max=$('reply-delay-max').valueAsNumber;if(!Number.isInteger(min)||!Number.isInteger(max)||min<0||max>60||min>max)throw Error('请输入 0–60 秒的有效回复延迟范围');payload.replyDelay={min,max};form.inert=true;$('account-select').disabled=true;$('managed-accounts').inert=true;$('new-account').disabled=true;try{const result=await api('whatsapp',payload);if(!isCurrent(current))return;configSaved('account');account=result.account.phone;await loadAccounts();await loadAccount();$('error').textContent='已保存';}finally{form.inert=false;$('managed-accounts').inert=false;$('new-account').disabled=false;$('account-select').disabled=loadingAccount;}});
$('refresh-inbox').onclick=action(loadInbox);
function notificationFormat(){for(const prefix of ['notify','notify-secondary']){const minutes=$(prefix+'-handoff-minutes');minutes.disabled=!$(prefix+'-handoff').checked;if(minutes.disabled&&!minutes.value)minutes.value=1;}$('notify-login-link-minutes').disabled=!$('notify-login-link').checked;$('notify-secondary-link-minutes').disabled=!$('notify-secondary-link').checked;$('notify-signing').hidden=$('notify-format').value!=='dingtalk';$('notify-secondary-signing').hidden=$('notify-secondary-format').value!=='dingtalk';}
$('notify-handoff').onchange=notificationFormat;$('notify-secondary-handoff').onchange=notificationFormat;$('notify-format').onchange=notificationFormat;$('notify-secondary-format').onchange=notificationFormat;$('notify-login-link').onchange=notificationFormat;$('notify-secondary-link').onchange=notificationFormat;
function showSavedLinkDuration(minutes){
 const select=$('notify-login-link-minutes');
 select.querySelector('[data-saved]')?.remove();
 if(![5,10,30,120,360].includes(minutes))return;
 const option=new Option((minutes<60?minutes+' 分钟':minutes/60+' 小时')+'（原设置）',String(minutes));
 option.dataset.saved='';select.add(option);
}
async function loadNotification(force=false){const auth=authRevision;if(configDrafts.has('notify')&&!force)return;const n=await globalApi('notification');if(auth!==authRevision||configDrafts.has('notify')&&!force)return;showSavedLinkDuration(n.loginLinkMinutes);putFields(noticeFields,{loginLinkMinutes:10080,handoffMinutes:1,...n,url:'',secret:'',clearSecret:false});const secondary=n.secondary||{format:'dingtalk',accountHealth:true};putFields(secondaryNoticeFields,{loginLinkMinutes:10080,handoffMinutes:1,...secondary,url:'',secret:'',clearSecret:false});$('notify-secondary-status').textContent=secondary.configured?(secondary.enabled?'已启用':'已配置 · 未启用'):'未配置';notificationFormat();$('notify-status').textContent=n.configured?(n.enabled?'已启用':'已配置 · 未启用')+(n.signed?' · 已加签':''):'未配置';configSaved('notify');}
async function loadAccountAlerts(){
 const auth=authRevision,result=await globalApi('account-alerts');if(auth!==authRevision)return;
 const box=$('account-alert-list');box.replaceChildren();
 for(const row of result.items||[]){
  const name=row.account_name||accountChoices.find(a=>a.phone===row.account)?.label||row.account;
  box.append(element('p',[beijingTime(row.created),row.destination==='secondary'?'Webhook 2':'Webhook 1',name,row.event==='whatsapp.account.recovered'?'恢复连接':'账号异常',connectionState(row.account_state),row.state==='cancelled'?'已取消':messageState(row.state),row.attempts?'重试 '+row.attempts+' 次':'',row.error].filter(Boolean).join(' · '),'muted'));
 }
 if(!box.childElementCount)box.textContent='暂无账号异常通知';
}
$('account-alert-refresh').onclick=action(loadAccountAlerts);
$('notify-account-test').onclick=action(async()=>{const control=$('notify-account-test');control.disabled=true;try{await globalApi('notification-test',{...getFields(noticeFields),accountTest:true});$('notify-status').textContent='账号异常测试发送成功（未保存修改）';}finally{control.disabled=false;}});
async function testSecondaryNotification(accountTest){
 const form=$('notification-form');if(form.inert)return;form.inert=true;
 try{await globalApi('notification-test',{...getFields(secondaryNoticeFields),destination:'secondary',accountTest});$('notify-secondary-status').textContent='测试发送成功（未保存修改）';}finally{form.inert=false;}
}
$('notify-secondary-test').onclick=action(()=>testSecondaryNotification(false));
$('notify-secondary-account-test').onclick=action(()=>testSecondaryNotification(true));
$('notify-secondary-clear').onclick=action(async()=>{if(!confirm('清除第二个 Webhook 配置？未保存的通知设置将丢失。'))return;await globalApi('notification',{clearSecondary:true});await loadNotification(true);});
$('notify-test').onclick=action(async()=>{const button=$('notify-test');button.disabled=true;try{await globalApi('notification-test',getFields(noticeFields));$('notify-status').textContent='测试发送成功（未保存修改）';}finally{button.disabled=false;}});
$('notification-form').onsubmit=action(async()=>{const form=$('notification-form');if(form.inert)return;const payload={...getFields(noticeFields),secondary:getFields(secondaryNoticeFields)};form.inert=true;try{await globalApi('notification',payload);await loadNotification(true);$('error').textContent='已保存';}finally{form.inert=false;}});
$('notify-clear').onclick=action(async()=>{if(!confirm('清除通知配置？'))return;await globalApi('notification',{clear:true,enabled:false,format:$('notify-format').value});await loadNotification(true);});
const recognitionFields=Object.fromEntries(['speech','vision'].map(kind=>[kind,{enabled:[kind+'-enabled','checked'],video:[kind+'-video','checked'],url:kind+'-url',model:kind+'-model',key:kind+'-key',clearKey:[kind+'-clear-key','checked'],...(kind==='speech'?{language:'speech-language',dailyRequests:['speech-budget','number']}:{})}]));
const recognitionKinds=['speech','vision'];
const recognitionNames={speech:'语音',vision:'视觉'};
function renderRecognition(kind,value){
 putFields(recognitionFields[kind],{dailyRequests:100,...value,key:'',clearKey:false});
 if(kind==='speech'){ $('speech-cloudflare-account').value='';showCloudflareSpeechAccount(value.url,value.model===cloudflareSpeechModel);updateSpeechProviderState(); }
 $(kind+'-status').textContent=value.enabled?'已启用'+(kind==='vision'?' · '+value.model:'')+(value.hasKey?' · 密钥已保存':''):value.url?'已配置 · 未启用':'未配置';
 configSaved(kind);
}
async function loadRecognition(){
 const auth=authRevision,value=await globalApi('recognition');
 if(auth!==authRevision)return;
 for(const kind of recognitionKinds)if(!configDrafts.has(kind))renderRecognition(kind,value[kind]);
}
async function saveRecognition(){
 const form=$('recognition-form');if(form.inert)return;
 const changes=Object.fromEntries(recognitionKinds.filter(kind=>configDrafts.has(kind)).map(kind=>[kind,getFields(recognitionFields[kind])]));
 if(changes.speech?.model===cloudflareSpeechModel&&!cloudflareSpeechEndpoint($('speech-cloudflare-account').value))throw Error('请填写有效的 Cloudflare Account ID');
 if(!Object.keys(changes).length){$('error').textContent='没有未保存的识别设置';return;}
 const auth=authRevision;form.inert=true;
 try{
  const result=await globalApi('recognition',changes);
  if(auth!==authRevision)return;
  for(const kind of Object.keys(changes))renderRecognition(kind,result[kind]);
  $('error').textContent='识别设置已保存';
 }finally{form.inert=false;}
}
async function checkRecognition(kind,testKind){
 const form=$('recognition-form');if(form.inert)return;
 const auth=authRevision,label=kind==='speech'?'语音':testKind==='video'?'视频':'图片',payload=getFields(recognitionFields[kind]);
 if(kind==='speech'&&payload.model===cloudflareSpeechModel&&!cloudflareSpeechEndpoint($('speech-cloudflare-account').value))throw Error('请填写有效的 Cloudflare Account ID');
 form.inert=true;$(kind+'-status').textContent='正在测试'+label+'…';
 try{
  const result=await globalApi(kind+'-test',kind==='vision'?{...payload,testKind}:payload);
  if(auth===authRevision)$(kind+'-status').textContent=label+'测试成功 · '+(result.elapsedMs/1000).toFixed(1)+' 秒';
 }catch(e){if(auth===authRevision){$(kind+'-status').textContent=label+'测试失败';throw e;}}finally{form.inert=false;}
}
async function clearRecognition(kind){
 const form=$('recognition-form');if(form.inert||!confirm('清除'+recognitionNames[kind]+'识别配置并停用？'))return;
 const auth=authRevision;form.inert=true;
 try{const result=await globalApi('recognition',{[kind]:{clear:true}});if(auth===authRevision)renderRecognition(kind,result[kind]);}finally{form.inert=false;}
}
$('recognition-form').onsubmit=action(saveRecognition);
const cloudflareSpeechModel='@cf/openai/whisper-large-v3-turbo';
function cloudflareSpeechEndpoint(id){
 const account=String(id||'').trim();return /^[a-f0-9]{32}$/i.test(account)?'https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/run/'+cloudflareSpeechModel:'';
}
const siliconflowSpeechURL='https://api.siliconflow.cn/v1/audio/transcriptions';
const siliconflowSpeechModel='FunAudioLLM/SenseVoiceSmall';
function speechProvider(url,model){
 if(model===cloudflareSpeechModel&&(!url||/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/run\/@cf\/openai\/whisper-large-v3-turbo$/i.test(url)))return 'cloudflare';
 if(url===siliconflowSpeechURL&&model===siliconflowSpeechModel)return 'siliconflow';
 return url||model?'legacy':'';
}
function updateSpeechProviderState(){
 const provider=speechProvider($('speech-url').value,$('speech-model').value);
 for(const name of ['cloudflare','siliconflow'])$('speech-'+name).setAttribute('aria-pressed',String(provider===name));
 $('speech-provider-note').textContent=provider==='cloudflare'?'Whisper V3 Turbo · 自动识别语言':provider==='siliconflow'?'SenseVoiceSmall · 自动识别语言':provider==='legacy'?'使用已保存的服务。':'按服务商选用模型。';
}
function showCloudflareSpeechAccount(url,selected=false){
 const match=String(url||'').match(/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/([a-f0-9]{32})\/ai\/run\/@cf\/openai\/whisper-large-v3-turbo$/i);
 $('speech-cloudflare-account-row').hidden=!match&&!selected;
 if(match)$('speech-cloudflare-account').value=match[1];
}
function speechPreset(currentUrl,url,model){
 return {url,model,clearDraftKey:String(currentUrl||'').trim()!==url};
}
function chooseSpeechPreset(url,model){
 const preset=speechPreset($('speech-url').value,url,model);
 if(preset.clearDraftKey){$('speech-key').value='';$('speech-clear-key').checked=false;}
 $('speech-url').value=preset.url;$('speech-model').value=preset.model;$('speech-language').value='auto';updateSpeechProviderState();
 showCloudflareSpeechAccount(preset.url,model===cloudflareSpeechModel);
 configChanged('speech');
 $('speech-status').textContent='已选择在线服务 · 填写密钥并测试后保存';
}
$('speech-cloudflare').onclick=()=>chooseSpeechPreset(cloudflareSpeechEndpoint($('speech-cloudflare-account').value),cloudflareSpeechModel);
$('speech-cloudflare-account').oninput=()=>chooseSpeechPreset(cloudflareSpeechEndpoint($('speech-cloudflare-account').value),cloudflareSpeechModel);
$('speech-siliconflow').onclick=()=>chooseSpeechPreset(siliconflowSpeechURL,siliconflowSpeechModel);
updateSpeechProviderState();
$('speech-test').onclick=action(()=>checkRecognition('speech'));
$('vision-test').onclick=action(()=>checkRecognition('vision','image'));
$('vision-test-video').onclick=action(()=>checkRecognition('vision','video'));
$('speech-clear').onclick=action(()=>clearRecognition('speech'));
$('vision-clear').onclick=action(()=>clearRecognition('vision'));
function renderTranslation(value){
 $('translation-enabled').checked=value.enabled===true;
 $('translation-key').value='';$('translation-region').value=value.region||'';$('translation-budget').value=value.monthlyCharacters??1800000;
 $('translation-status').textContent=value.enabled?'已启用 · 简体中文':value.hasKey?'已配置 · 未启用':'未配置';
 configSaved('translation');
}
async function loadTranslation(){
 const auth=authRevision,value=await globalApi('translation');
 if(auth===authRevision&&!configDrafts.has('translation'))renderTranslation(value);
}
function translationPayload(){return {enabled:$('translation-enabled').checked,key:$('translation-key').value,region:$('translation-region').value,monthlyCharacters:Number($('translation-budget').value)};}
$('translation-form').onsubmit=action(async()=>{
 const form=$('translation-form');if(form.inert)return;const auth=authRevision;form.inert=true;
 try{const value=await globalApi('translation',translationPayload());if(auth===authRevision)renderTranslation(value);}finally{form.inert=false;}
});
$('translation-test').onclick=action(async()=>{
 const form=$('translation-form');if(form.inert)return;const auth=authRevision;form.inert=true;$('translation-status').textContent='正在测试…';
 try{const result=await globalApi('translation-test',translationPayload());if(auth===authRevision)$('translation-status').textContent='测试成功 · '+(result.elapsedMs/1000).toFixed(1)+' 秒';}
 catch(e){if(auth===authRevision){$('translation-status').textContent='测试失败';throw e;}}finally{form.inert=false;}
});
$('translation-clear').onclick=action(async()=>{
 const form=$('translation-form');if(form.inert||!confirm('清除翻译配置并停用？'))return;const auth=authRevision;form.inert=true;
 try{const value=await globalApi('translation',{clear:true});if(auth===authRevision)renderTranslation(value);}finally{form.inert=false;}
});
let cloudHealthRequest=0;
async function loadCloudHealth(){
 const auth=authRevision,request=++cloudHealthRequest;
 const value=await globalApi('cloud-health');
 if(auth!==authRevision||request!==cloudHealthRequest)return;
 const box=$('cloud-health');box.replaceChildren();
 const labels={disabled:'未启用',budget_exhausted:'预算已用完',budget_unavailable:'用量存储异常',checking:'测试中',cooldown:'暂时暂停',recovering:'等待恢复测试',available:'近期请求成功',unverified:'已启用，待验证'};
 const reasons={credentials:'密钥或权限错误',quota:'付费或额度问题',rate_limit:'接口限流',unavailable:'连续服务故障'};
 for(const [kind,label] of [['speech','语音'],['translation','翻译'],['intent','意向']]){
  const v=value[kind]||{},today=v.usage?.today||v,month=v.usage?.monthly||{},row=element('div','','cloud-health-item');
  const unit=kind==='speech'?'分钟':'字符',amount=n=>kind==='speech'?(Number(n||0)/60000).toFixed(1):Number(n||0).toLocaleString('zh-CN');
  const day=kind==='speech'?today.audioMs:today.characters,total=kind==='speech'?month.audioMs:month.characters;
  const status=labels[v.state]||'未知',name=element('strong',label),state=element('span',status,'cloud-health-state');
  state.dataset.state=v.state||'unknown';row.append(name,state,element('span','日 '+amount(day)+' / 月 '+amount(total)+' '+unit,'cloud-health-usage'));
  const detail=['本地统计，非计费额度','今日任务 '+(today.started||0)+' · 成功 '+(today.succeeded||0)+' · 失败 '+(today.failed||0)+' · 暂停 '+(today.blocked||0),'请求 日 '+(today.requests||0)+' / 月 '+(month.requests||0)];
  if(kind==='speech')detail.push('本月未知时长 '+(month.unknownDuration||0)+' 次');
  if(v.usage&&!v.usage.storageHealthy)detail.push('本地统计保存异常');
  if(v.state==='cooldown')detail.push((reasons[v.reason]||'服务异常')+' · '+beijingTime(v.retryAt)+' 后恢复测试');
  const reference=v.reference;
  if(reference&&Number.isFinite(reference.limit)&&reference.limit>0&&v.usage){
   const period=reference.period==='month'?month:today,used=Number(period[reference.field]||0);
   const ratio=Math.max(0,used/reference.limit),percent=(ratio*100).toFixed(ratio<0.01&&used>0?2:1)+'%';
   const meter=element('span','','cloud-health-meter'),progress=document.createElement('progress');
   progress.max=reference.limit;progress.value=Math.min(reference.limit,used);progress.setAttribute('aria-label',reference.label+' · 本地估算 '+percent);
   meter.dataset.high=String(ratio>=0.8);
   const limit=reference.field==='audioMs'?(reference.limit/60000).toFixed(0)+' 分钟':reference.limit.toLocaleString('zh-CN')+(reference.field==='requests'?' 次':' 字');
   const amount=reference.field==='audioMs'?(used/60000).toFixed(1):used.toLocaleString('zh-CN');
   meter.append(progress,element('span',percent),element('span',(kind==='intent'?' / 本地预算 ':' / 免费参考 ')+limit));meter.title=reference.label+'；本地'+(reference.period==='month'?'本月':'今日')+' '+amount+'，非账户实际剩余额度';row.append(meter);
   detail.push(meter.title);
  }else detail.push('服务商额度未获取');
  if(v.budget&&kind!=='intent'){
   const cap=v.budget,used=Number(cap.used)||0,limit=Number(cap.limit)||1,ratio=used/limit;
   const meter=element('span','','cloud-health-meter'),progress=document.createElement('progress');progress.max=limit;progress.value=Math.min(used,limit);
   const percent=(ratio*100).toFixed(ratio<0.01&&used>0?2:1)+'%';
   meter.dataset.high=String(ratio>=0.8);meter.title='本地'+(cap.period==='month'?'每月':'每日')+'调用预算：'+used.toLocaleString('zh-CN')+' / '+limit.toLocaleString('zh-CN')+(cap.field==='characters'?' 字符':' 次');progress.setAttribute('aria-label',meter.title);meter.append(progress,element('span','预算 '+percent));row.append(meter);detail.push(meter.title);
  }
  row.title=detail.join('；');box.append(row);
 }
}
$('cloud-health-refresh').onclick=action(loadCloudHealth);
function renderIntentRecognition(value){
 $('intent-recognition-enabled').checked=value.enabled===true;
 if(!value.enabled)$('simulation-ai').checked=false;
 $('simulation-ai').disabled=!value.enabled;
 $('simulation-ai-hint').textContent=value.enabled?'勾选后，按顺序只对照一次：普通首条来信或菜单后第一条需辅助判断的需求。文本会脱敏并消耗识别额度。案例回放只用本地规则。':'可在系统设置中启用意向识别。';
 $('intent-recognition-priority').value=value.priority||'ai';
 $('intent-recognition-budget').value=value.dailyRequests??1000;
 $('intent-recognition-key').value='';
 $('intent-recognition-status').textContent=value.enabled?'已启用 · BGE-M3 · '+(value.priority==='local'?'本地优先':'AI 优先'):value.hasKey?'已配置 · 未启用':'未配置';
 configSaved('intent');
}
async function loadIntentRecognition(){
 const auth=authRevision,value=await globalApi('intent-recognition');
 if(auth===authRevision&&!configDrafts.has('intent'))renderIntentRecognition(value);
}
function intentRecognitionPayload(){return {enabled:$('intent-recognition-enabled').checked,priority:$('intent-recognition-priority').value,dailyRequests:Number($('intent-recognition-budget').value),key:$('intent-recognition-key').value};}
$('intent-recognition-form').onsubmit=action(async()=>{
 const form=$('intent-recognition-form');if(form.inert)return;const auth=authRevision;form.inert=true;
 try{const value=await globalApi('intent-recognition',intentRecognitionPayload());if(auth===authRevision)renderIntentRecognition(value);}finally{form.inert=false;}
});
$('intent-recognition-test').onclick=action(async()=>{
 const form=$('intent-recognition-form');if(form.inert)return;const auth=authRevision;form.inert=true;$('intent-recognition-status').textContent='正在测试…';
 try{const result=await globalApi('intent-recognition-test',intentRecognitionPayload());if(auth===authRevision)$('intent-recognition-status').textContent='测试成功 · '+(result.elapsedMs/1000).toFixed(1)+' 秒';}
 catch(e){if(auth===authRevision){$('intent-recognition-status').textContent='测试失败';throw e;}}finally{form.inert=false;}
});
$('intent-recognition-clear').onclick=action(async()=>{
 const form=$('intent-recognition-form');if(form.inert||!confirm('清除意向识别配置并停用？'))return;const auth=authRevision;form.inert=true;
 try{const value=await globalApi('intent-recognition',{clear:true});if(auth===authRevision)renderIntentRecognition(value);}finally{form.inert=false;}
});
function settingsTab(name){
 for(const p of document.querySelectorAll('[data-settings-page]'))p.hidden=p.dataset.settingsPage!==name;
 for(const b of document.querySelectorAll('[data-settings-tab]'))b.setAttribute('aria-pressed',String(b.dataset.settingsTab===name));
 if(name==='recognition'&&!$('dashboard').hidden)void loadCloudHealth().catch(()=>{});
 if(name==='maintenance'&&!$('dashboard').hidden)void loadRuntimeHealth().catch(()=>{});
}
for(const b of document.querySelectorAll('[data-settings-tab]'))b.onclick=()=>settingsTab(b.dataset.settingsTab);
function tab(name){
 if(typeof signedUser!=='undefined'&&signedUser?.role==='operator'&&!['inbox','overview','media'].includes(name))return;
 if(name==='users')action(loadUsers)();
 if(name==='learning'&&!$('dashboard').hidden)action(()=>learningUI.open())();
 if(name!==activePanel()){resetPreview();cancelConversationCopy();}
 if(name!=='accounts')clearQR();
 for(const p of document.querySelectorAll('[data-panel]'))p.hidden=p.dataset.panel!==name;
 for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===name));
 const active=document.querySelector('[data-tab][aria-pressed="true"]');if(active)$('page-title').textContent=active.textContent.trim();
 if(!$('dashboard').hidden){if(['inbox','overview'].includes(name))scheduleRefresh();for(const fn of ({settings:[loadLogSettings,loadDiagnostics,loadCloudHealth],media:[loadMedia]}[name]||[]))fn().catch(()=>{});}
 if(name==='settings'&&!$('dashboard').hidden&&!document.querySelector('[data-settings-page="maintenance"]').hidden)void loadRuntimeHealth().catch(()=>{});
 if(name==='rules'&&!$('dashboard').hidden)void refreshRules();
 armPoll(name==='accounts'||name==='settings');
}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>tab(b.dataset.tab);
// Keep a single set of permission-filtered navigation controls at every size.
function setupWorkspaceNavigation(){
 const nav=$('nav'),toggle=$('nav-toggle'),drawer=$('nav-drawer'),menu=$('profile-menu');
 const narrow=window.matchMedia('(max-width:760px)');
 menu.ontoggle=()=>{
  if(menu.open)menu.querySelector('.profile-identity').textContent=$('signed-user').textContent;
 };
 if(!drawer.showModal)document.body.classList.add('inline-nav');
 let compact=false;
 try{compact=localStorage.getItem('automsg-compact-nav')==='1';}catch{}
 for(const item of nav.querySelectorAll('[data-tab]'))item.title=item.textContent.trim();
 function restoreNav(){
  if(nav.parentElement===drawer)$('dashboard').prepend(nav);
 }
 function syncNav(){
  if(!narrow.matches&&drawer.open){drawer.close();restoreNav();}
  const expanded=narrow.matches?(drawer.showModal?drawer.open:document.body.classList.contains('nav-open')):!compact;
  document.body.classList.toggle('compact-nav',compact&&!narrow.matches);
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.title=expanded?'收起导航':'展开导航';
  toggle.setAttribute('aria-label',toggle.title);
 }
 toggle.onclick=()=>{
  if(narrow.matches&&!drawer.showModal)document.body.classList.toggle('nav-open');
  else if(narrow.matches){
   drawer.append(nav);
   drawer.showModal();
   nav.querySelector('[aria-pressed=true]')?.focus();
  }else{
   compact=!compact;
   try{localStorage.setItem('automsg-compact-nav',compact?'1':'0');}catch{}
  }
  syncNav();
 };
 $('nav-close').onclick=()=>drawer.close();
 drawer.addEventListener('close',()=>{if(!drawer.open){restoreNav();syncNav();}});
 drawer.addEventListener('click',e=>{
  if(e.target===drawer&&e.clientX>drawer.getBoundingClientRect().right)drawer.close();
 });
 nav.addEventListener('click',e=>{
  if(!e.target.closest('[data-tab]'))return;
  if(drawer.open)drawer.close();
  else if(document.body.classList.contains('nav-open')){document.body.classList.remove('nav-open');syncNav();}
  window.scrollTo(0,0);
 });
 document.addEventListener('click',e=>{
  if(menu.open&&(!menu.contains(e.target)||e.target.closest('button')))menu.open=false;
  const tools=document.querySelector('.rule-tools[open]');
  if(tools&&(!tools.contains(e.target)||e.target.closest('button')))tools.open=false;
 });
 document.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  const popover=menu.open?menu:document.querySelector('.rule-tools[open]');
  if(popover){popover.open=false;popover.querySelector('summary').focus();}
 });
 if(narrow.addEventListener)narrow.addEventListener('change',syncNav);
 else narrow.addListener(syncNav);
 syncNav();
}
setupWorkspaceNavigation();

function applyTheme(value){
 if(!['system','light','dark'].includes(value))value='system';
 if(value==='system')delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=value;
 $('theme-mode').value=value;
}
let savedTheme='system';try{savedTheme=localStorage.getItem('automsg-theme')||'system';}catch{}
applyTheme(savedTheme);
$('theme-mode').onchange=()=>{const value=$('theme-mode').value;applyTheme(value);try{localStorage.setItem('automsg-theme',value);}catch{}};

async function loadAccounts(){
  const current=snapshot(),list=(await api('accounts',undefined,{},'')).accounts;if(!isCurrent(current))return;accountChoices=list;
  const sel=$('account-select');const placeholder=new Option('未选择账号','');placeholder.disabled=true;sel.replaceChildren(placeholder);
  for(const a of list)sel.add(new Option((a.archived?'[停用] ':'')+a.label,a.phone));
  if(!list.some(a=>a.phone===account))account=list.find(a=>!a.archived)?.phone||list[0]?.phone||'';
  sel.value=account;renderAccountChoices();
}
let accountChoices=[],accountLoadFailed=false;
function visibleManagedAccounts(items,query){
 const q=String(query||'').trim().toLocaleLowerCase();
 return items.filter(item=>!q||String(item.label||'').toLocaleLowerCase().includes(q)).sort((a,b)=>Number(!!a.archived)-Number(!!b.archived));
}
function renderAccountChoices(){
 const root=$('managed-accounts');root.replaceChildren();
 const search=$('managed-account-search');
 search.hidden=accountChoices.length<5;
 search.parentElement.hidden=search.hidden;
 if(search.hidden)search.value='';
 const visible=visibleManagedAccounts(accountChoices,search.value);
 $('managed-account-count').textContent=accountChoices.length+' 个'+(search.value.trim()?' · '+visible.length+' 匹配':'');
 const empty=$('managed-account-empty');
 empty.hidden=!!visible.length;
 empty.textContent=accountChoices.length?'没有匹配的账号。':'暂无账号，请新增账号。';
 for(const item of visible){
  const b=button('',action(()=>choose(item.phone)),{cls:'managed-account'}),selected=item.phone===account;
  b.setAttribute('aria-pressed',String(selected));
  const state=item.archived?'已停用':item.enabled?'自动回复开启':'自动回复关闭';
  const kind=item.kind==='history'?'仅历史记录':'内置扫码';
  const title=element('span','','managed-account-title');
  title.append(element('strong',item.label),element('span',selected?'当前':'','managed-current'));
  const meta=element('span','','managed-account-meta');
  meta.append(element('small',kind),element('small',state,item.archived?'managed-paused':item.enabled?'managed-enabled':'managed-paused'));
  b.append(title,meta);root.append(b);
 }
 if(!account&&accountChoices.length)root.append(element('div','新增账号 · 未保存','managed-draft'));
 root.hidden=!root.children.length;
}
async function loadAccount(){
 learningUI.clear();
 const revision=++accountRevision,current=snapshot();resetPreview();if($('reception-dialog').open){$('reception-dialog').close();receptionDraft=null;}if($('catalogue-dialog').open)$('catalogue-dialog').close();clearQR();closeQuick();loadingAccount=true;accountLoadFailed=false;$('account-load-error').hidden=true;$('dashboard').inert=true;$('account-select').disabled=true;
 try{
  inboxFingerprint='';chatFingerprint='';statsFingerprint='';disconnectEvents();selectedCustomer='';page=1;inboxQuery.recentPage=1;setInboxView(false);
  resetConversation();resetLogSettings();$('media-file').value='';showMediaFilename();$('inbox-empty').hidden=true;$('recent-heading').hidden=true;$('contacts-empty').hidden=true;$('customer-search').value='';$('category-filter').value='';$('level-filter').value='';$('unread-only').checked=false;$('pending-only').checked=false;$('customer-sort').value='';$('search-messages').checked=false;$('media-search').value='';$('media-kind-filter').value='';$('contacts').selectedPhone='';$('contacts').replaceChildren();$('messages').replaceChildren();
  const view=await api('account-view');if(!isCurrent(current))return;
  rules=view.rules;rulesVersion='';selectedRuleId='';localeEdit='';expandedStep=null;advancedRuleId='';advancedRuleOpen=false;$('rule-search').value='';$('rule-filter').value='';dirty=false;rememberRuleVersion(view.rulesVersion);$('result').textContent='';$('simulation-result').replaceChildren();$('simulate-form').reset();await loadMedia({items:view.media});if(!isCurrent(current))return;
  if(signedUser?.role==='operator')archivedAccount=false;
  else{render();await loadWA(view);if(!isCurrent(current))return;}
  await loadQuick({items:view.quick});if(!isCurrent(current))return;
  const panel=activePanel();
  if(panel==='inbox')await loadInbox();else if(panel==='overview')await loadStats();else if(panel==='learning')await learningUI.open();else if(panel==='settings')await Promise.allSettled([loadLogSettings(),loadDiagnostics()]);
  if(isCurrent(current))connectEvents();
 }catch(err){if(isCurrent(current)){accountLoadFailed=true;disconnectEvents();$('account-load-message').textContent=err.message||'无法读取账号资料';$('account-load-error').hidden=false;}throw err;}finally{if(revision===accountRevision){loadingAccount=false;$('dashboard').inert=accountLoadFailed;$('account-select').disabled=false;armPoll();}}
}
async function choose(id){if(quickSaving){$('account-select').value=account;return false;}if($('wa-form').inert){$('account-select').value=account;return false;}if(id===account&&!accountLoadFailed)return true;if(ruleWritePending){$('account-select').value=account;throw Error('规则正在保存，请稍后切换账号');}if(loadingAccount){$('account-select').value=account;return;}if(!accountLoadFailed&&hasAccountUnsavedWork()&&!confirm('当前账号未保存的修改或回复草稿将丢失，继续？')){$('account-select').value=account;return false;}account=id;$('account-select').value=id;renderAccountChoices();await loadAccount();if(!id)tab('accounts');return true;}
$('retry-account-load').onclick=action(async()=>{if(!loadingAccount)await loadAccount();});
$('account-select').onchange=action(()=>choose($('account-select').value));
$('new-account').onclick=action(()=>choose(''));
$('managed-account-search').oninput=()=>renderAccountChoices();
function fillMedia(select,value='',pdfOnly=false){
 const items=pdfOnly?mediaItems.filter(m=>m.mime==='application/pdf'):mediaItems;
 select.replaceChildren(new Option(select.id==='manual-media'?'素材库':'无附件',''));for(const m of items)select.add(new Option(m.name,m.id));
 if(value&&!items.some(m=>m.id===value))select.add(new Option(pdfOnly?'无效 PDF，请重新选择':'素材不存在',value));
 select.value=value;
}
let mediaRequest=0;
async function loadMedia(preloaded){
 const current=snapshot(),request=++mediaRequest,data=preloaded??await api('media',undefined,{},current.account);if(!isCurrent(current)||request!==mediaRequest)return false;
 mediaItems=data.items;fillMedia($('manual-media'),$('manual-media').value);renderMediaList();return true;
}
function mediaIcon(kind){
 const node=document.createElementNS('http://www.w3.org/2000/svg','svg');
 const line=document.createElementNS(node.namespaceURI,'path');
 const paths={
  image:'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.01',
  document:'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6m-6 4h4',
  video:'M3 5h13v14H3z M16 10l5-3v10l-5-3',
  folder:'M3 5h7l2 2h9v13H3z M3 10h18'
 };
 node.setAttribute('class','icon');node.setAttribute('aria-hidden','true');node.setAttribute('viewBox','0 0 24 24');
 line.setAttribute('d',paths[kind]||paths.folder);line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-linejoin','round');line.setAttribute('stroke-width','1.6');node.append(line);
 return node;
}
function renderMediaList(){
 const current=snapshot(),list=$('media-list'),query=$('media-search').value.trim().toLowerCase();list.replaceChildren();
 const kind=$('media-kind-filter').value,visible=mediaItems.filter(m=>(!kind||m.kind===kind)&&m.name.toLowerCase().includes(query));$('media-count').textContent=visible.length===mediaItems.length?mediaItems.length+' 个素材':visible.length+' / '+mediaItems.length+' 个素材';
 for(const m of visible){
  const info=element('div','','media-info');info.append(element('strong',m.name),element('small',({image:'图片',video:'视频',document:'文档'}[m.kind]||'文件')+' · '+(m.size/1048576).toFixed(2)+' MB'));
  const row=entry(list,[info,button('预览',action(()=>{if(isCurrent(current))return previewFile('/api/media-file?'+new URLSearchParams({account:current.account,id:m.id}),m.name);})),button('删除',action(async()=>{if(!isCurrent(current)||!confirm('删除素材 '+m.name+'？'))return;await deleteMedia(current,m.id);}),{cls:'text-danger'})]);row.classList.add('media-row');row.prepend(mediaIcon(m.kind));
 }
 if(!visible.length){
  const empty=element('p',mediaItems.length?'没有匹配的素材':'暂无素材，上传后可用于自动回复','empty-state');
  empty.prepend(mediaIcon('folder'));list.append(empty);
 }
}
$('media-search').oninput=renderMediaList;$('media-kind-filter').onchange=renderMediaList;
const mediaDeletes=new Set();
async function deleteMedia(current,id){
 const key=JSON.stringify([current.account,id]);if(mediaDeletes.has(key)||!isCurrent(current))return;
 mediaDeletes.add(key);
 try{await api('media-delete',{id},{},current.account);if(isCurrent(current)&&await loadMedia()&&isCurrent(current)){render();$('error').textContent='已删除';}}
 catch(err){if(isCurrent(current))throw err;}finally{mediaDeletes.delete(key);}
}
function showMediaFilename(){
 const file=$('media-file').files[0];
 $('media-filename').textContent=file?.name||'未选择文件';
}
$('media-file').onchange=showMediaFilename;
let mediaUploading=false;
$('media-form').onsubmit=action(async()=>{
 if(!account)throw Error('请先选择账号');if(mediaUploading)return;
 const input=$('media-file'),file=input.files[0];if(!file)return;if(file.size>(file.type.startsWith('image/')?5:16)*1048576)throw Error(file.type.startsWith('image/')?'图片不能超过 5 MB':'文件不能超过 16 MB');
 const current=snapshot(),control=$('media-form').querySelector('button');mediaUploading=true;control.disabled=true;
 try{const query=new URLSearchParams({account:current.account,name:file.name,mime:file.type});const r=await fetch('/api/media-upload?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});const data=await r.json();if(!isCurrent(current))return;if(!r.ok)throw Error(data.error||'上传失败');if(input.files[0]===file){input.value='';showMediaFilename();}if(await loadMedia()&&isCurrent(current)){render();$('error').textContent='已上传';}}
 catch(err){if(isCurrent(current))throw err;}finally{mediaUploading=false;control.disabled=false;}
});
// Suggest the actual configured quick reply in the customer's language.
 // Suggestions insert a draft only: no attachment or message is sent.
function localizedQuickSuggestions(rules,customer){
 if(!customer||customer.opted_out)return [];
 const lang=customer.language||'en',found=rules.filter(r=>r.enabled!==false&&r.receptionMode==='quick'&&r.intent===customer.intent);
 if(found.length!==1)return [];
 const r=found[0],localized=r.locales?.[lang]||{},result=[];
 for(const [key,label] of [['reply','明确需求'],...(customer.source==='ad'&&['Purchase','Distributor'].includes(r.intent)?[['completion','广告结束语']]:[])]){
  const body=localized[key]||(lang==='en'?r[key]:'');
  if(typeof body!=='string'||!body.trim()||body.includes('{{')||result.some(x=>x.body===body))continue;
  result.push({id:'@suggest:'+key,title:r.intent+' · '+label+' · '+lang,body});
 }
 return result;
}
function refreshQuickOptions(){
 const sel=$('quick-select'),ctx=sel.customerContext;
 const suggestions=ctx&&ctx.account===account&&ctx.customer.phone===selectedCustomer?localizedQuickSuggestions(rules,ctx.customer):[];
 const lang=ctx&&ctx.account===account&&ctx.customer.phone===selectedCustomer?ctx.customer.language||'':'';
 const rank=x=>lang&&x.language===lang?0:!x.language?1:2;
 const ordered=[...quickItems].sort((a,b)=>rank(a)-rank(b));
 const key=JSON.stringify([lang,ordered,suggestions]);
 if(sel.quickKey===key)return;
 sel.quickKey=key;sel.quickChoices=[...suggestions,...ordered];
 sel.replaceChildren(new Option('快捷话术',''));for(const x of sel.quickChoices)sel.add(new Option(x.title+(x.language?' · '+(replyLanguages.find(([code])=>code===x.language)?.[1]||x.language):''),x.id));
}
async function loadQuick(preloaded){
 const current=snapshot(),r=preloaded??await api('quick',undefined,{},current.account);if(!isCurrent(current))return false;
 quickItems=r.items;refreshQuickOptions();return true;
}
$('quick-select').onchange=()=>{const x=($('quick-select').quickChoices||quickItems).find(x=>x.id===$('quick-select').value);if(x&&(!hasReplyDraft()||confirm('替换当前回复草稿？')))$('manual-text').value=x.body;$('quick-select').value='';};
let quickDraft=null,quickScope=null,quickSaving=false;
function renderQuick(){const root=$('quick-editor');root.replaceChildren();for(const [i,x] of (quickDraft||[]).entries()){const row=entry(root,[],'rule');field(row,'名称',x.title,v=>x.title=v,'text',false);const lang=options(element('select'),[['','通用'],...replyLanguages],x.language||'');lang.onchange=()=>{x.language=lang.value;};labeled(row,'适用语言',lang);field(row,'话术',x.body,v=>x.body=v,'textarea',false);row.append(button('删除',()=>{if(quickSaving||!quickDraft)return;quickDraft.splice(i,1);renderQuick();}));}}
function closeQuick(){
 if(quickSaving)return;
 quickDraft=null;quickScope=null;$('quick-editor').replaceChildren();if($('quick-dialog').open)$('quick-dialog').close();
}
$('edit-quick').onclick=action(async()=>{
 if(!account)throw Error('请先选择账号');const control=$('edit-quick'),dialog=$('quick-dialog'),current=snapshot();if(control.disabled||dialog.open)return;
 control.disabled=true;try{if(!await loadQuick()||!isCurrent(current)||activePanel()!=='inbox')return;quickDraft=JSON.parse(JSON.stringify(quickItems));quickScope=current;renderQuick();dialog.showModal();}finally{control.disabled=false;}
});
$('quick-add').onclick=()=>{if(!quickDraft||quickSaving)return;quickDraft.push({id:newId(),title:'',body:'',language:''});renderQuick();};
$('quick-save').onclick=action(async()=>{
 if(!quickDraft||quickSaving||!isCurrent(quickScope))return;
 const current=quickScope,items=JSON.parse(JSON.stringify(quickDraft)),dialog=$('quick-dialog');quickSaving=true;dialog.inert=true;
 try{await api('quick',{items},{},current.account);if(!isCurrent(current))return;await loadQuick();if(isCurrent(current)){$('error').textContent='已保存';quickSaving=false;closeQuick();}}
 finally{quickSaving=false;dialog.inert=false;if(quickScope&&!isCurrent(quickScope))closeQuick();}
});
$('quick-close').onclick=closeQuick;
$('quick-dialog').oncancel=e=>{e.preventDefault();closeQuick();};
let logSettingsRequest=0,logDraftRevision=0,logDirty=false;
function resetLogSettings(){
 logSettingsRequest++;logDraftRevision++;logDirty=false;$('log-days').value='7';$('log-days').disabled=true;$('save-log-days').disabled=true;$('clear-logs').disabled=true;$('diagnostics').replaceChildren();$('diagnostics').textContent=account?'正在读取当前账号…':'请选择账号';$('task-diagnostics').replaceChildren();
}
async function loadLogSettings(){
 const current=snapshot(),request=++logSettingsRequest,draft=logDraftRevision,r=await api('log-settings',undefined,{},current.account);
 if(!isCurrent(current)||request!==logSettingsRequest)return;
 if(!logDirty&&draft===logDraftRevision)$('log-days').value=String(r.days);
 $('log-days').disabled=!current.account;$('save-log-days').disabled=!current.account;$('clear-logs').disabled=!current.account;
}
$('log-days').onchange=()=>{logDirty=true;logDraftRevision++;};
$('save-log-days').onclick=action(async()=>{
 const current=snapshot(),control=$('save-log-days'),draft=logDraftRevision,days=Number($('log-days').value);if(control.disabled||!current.account)return;control.disabled=true;
 try{await api('log-settings',{days},{},current.account);if(isCurrent(current)){if(draft===logDraftRevision)logDirty=false;await loadDiagnostics();if(isCurrent(current))$('error').textContent='已保存';}}finally{if(isCurrent(current))control.disabled=false;}
});
$('clear-logs').onclick=action(async()=>{
 const current=snapshot(),control=$('clear-logs');if(control.disabled||!current.account||!confirm('清空当前账号异常日志？聊天记录不会删除。'))return;control.disabled=true;
 try{await api('log-clear',{},{},current.account);if(isCurrent(current))await loadDiagnostics();}finally{if(isCurrent(current))control.disabled=false;}
});
$('simulate-form').onsubmit=action(()=>runSimulation({
 label:'手动模拟',messages:$('simulation-single').checked?[$('simulation-input').value.trim()]:$('simulation-input').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),
 compareAI:$('simulation-ai').checked,
 advertisement:$('simulation-ad').checked,phone:$('simulation-phone').value.trim()
}));
// Synthetic inputs only. A preset never reads or replaces the operator's draft or phone.
const simulationCases=[
 {label:'广告 · 项目询价',advertisement:true,messages:['Hi','Yes','For project contract']},
 {label:'广告 · 代理',advertisement:true,messages:['Hello','2']},
 {label:'连续问候',advertisement:false,messages:['Hi','How are you doing!?','I need quotation']},
 {label:'密码求助',advertisement:false,messages:['Hello','I forgot my password']}
];
const replayBar=element('div','','filters');
replayBar.setAttribute('role','group');replayBar.setAttribute('aria-label','脱敏案例回放');
replayBar.append(element('span','脱敏案例回放','muted'));
for(const sample of simulationCases)replayBar.append(button(sample.label,action(()=>runSimulation(sample))));
$('simulation-result').before(replayBar);

let simulationRequest=0;
async function runSimulation({label,messages,advertisement,phone='',compareAI=false}){
 const current=snapshot(),request=++simulationRequest,root=$('simulation-result');
 const active=()=>request===simulationRequest&&isCurrent(current);
 root.replaceChildren(element('p',label+' · 正在模拟…','muted'));
 try{
  const {turns,comparison}=await api('simulate',{rules,messages,advertisement,phone,compareAI},{},current.account);
  if(active())renderSimulation(root,label,turns,comparison);
 }catch(err){
  if(!active())return;
  root.replaceChildren();throw err;
 }
}
function renderSimulation(root,label,turns,comparison){
 const sends=t=>Boolean(t.reply||t.mediaId),handoff=turns.findIndex(t=>t.state==='handoff');
 const states={cooldown:'重复回复已拦截',awaiting_followup:'等待附件后回复',collecting:'确认需求',directory:'接待引导',answered:'已回答',completed:'已完成',invalid:'待补充信息',opted_out:'客户已退订',opted_in:'客户重新订阅 · 仍需人工恢复',unmatched:'未匹配',paused:'自动接待暂停'};
 root.replaceChildren(element('p',[label,turns.length+' 轮','模拟回复 '+turns.filter(sends).length+' 次','附件 '+turns.filter(t=>t.mediaId).length+' 次',handoff<0?'未转人工':'第 '+(handoff+1)+' 轮转人工'].join(' · '),'muted'));
 if(comparison){
  const {local,semantic,semanticState}=comparison;
  const names={purchase:'采购',dealer:'寻找当地经销商',project:'工程项目咨询',distributor:'代理合作',catalog:'产品目录',technical:'技术参数',support:'技术支持',human:'人工协助',oem:'OEM/ODM 定制'};
  const states={confirmed:'与本地询价判断一致',protected:'保留明确项目询价',advertisement:'广告菜单无需模型辅助',menu_handoff:'未确定可用的菜单选项，确认收到并转人工',ad_handoff:'未确定可用的采购或代理选项，确认收到并转人工',local:'本地规则优先，未调用模型',disabled:'意向识别未启用',unresolved:'未明确或服务不可用，沿用本地判断',matched:'采用语义匹配结果',no_rule:'没有可用规则，沿用本地判断'};
  const card=element('div','','simulation-compare');
  card.append(element('strong',comparison.turn?'第 '+comparison.turn+' 条消息对照':'首条消息对照'),element('div','本地规则 · '+[local.intent||'未分类',intentReason(local.reason)].filter(Boolean).join(' · ')),
   element('div',['BGE-M3',semantic?names[semantic.intent]||semantic.intent:'',semantic?'相似度 '+semantic.score.toFixed(3)+' · 分差 '+semantic.margin.toFixed(3):'',states[semanticState]].filter(Boolean).join(' · ')));
  if(comparison.diagnostic)card.append(element('small',learningUI.diagnosis(comparison.diagnostic),'muted'));
  root.append(card);
 }
 for(const [i,t] of turns.entries()){
  const transfer=t.state==='handoff'?'转人工':handoff>=0&&i>handoff?'人工已接管':'不转人工';
  const lang=replyLanguages.find(([code])=>code===t.language)?.[1]||t.language;
  const reason=intentReason(t.reason)||(['menu_followup','menu_wait'].includes(t.reason?.kind)?'等待客户说明需求 · 未重发菜单':'');
  const detail=[t.deferred?'接管满 5 分钟后复核，人工已回复则取消':states[t.state],reason,lang,t.fields?.map(f=>f.field+'：'+f.value).join('，')].filter(Boolean).join(' · ');
  const row=entry(root,[
   element('strong',(i+1)+'. 客户：'+t.message),
   element('div',[
    t.reason?.recognizedIntent==='Commercial inquiry'?'项目合同咨询':t.reason?.recognizedIntent==='Catalog'?'索取产品目录':'',
    (t.reason?.recognizedIntent?'接待意向：':'意向：')+(t.intent||'未判定'),sends(t)?'模拟回复':'不回复',transfer
   ].filter(Boolean).join(' · '))
  ]);
  if(detail)row.append(element('small',detail));
  if(sends(t))row.append(element('div',[t.mediaId?'[附件]':'',t.reply].filter(Boolean).join(' ')));
 }
}
let heartbeatTimer=null;
function showLiveStatus(text){
 const node=$('live-status');
 node.textContent=text;
 node.classList?.toggle('connected',live);
}
function disconnectEvents(){clearTimeout(heartbeatTimer);heartbeatTimer=null;events?.close();events=null;live=false;clearTimeout(eventTimer);eventTimer=null;clearTimeout(pollTimer);pollTimer=null;showLiveStatus('未连接');}
function scheduleRefresh(){
 if(accountLoadFailed||document.visibilityState==='hidden'||$('dashboard').hidden||eventTimer||!['inbox','overview'].includes(activePanel()))return;
 eventTimer=setTimeout(()=>{eventTimer=null;if(document.visibilityState==='hidden'||$('dashboard').hidden)return;const fn={inbox:loadInbox,overview:loadStats}[activePanel()];if(fn)fn().catch(()=>{});},200);
}
// Only the currently visible account panel owns a polling timer. The global
// update watcher is independent; active SSE removes inbox/overview fallback polling.
function pollTask(){
 if(loadingAccount||accountLoadFailed||$('dashboard').hidden||document.visibilityState==='hidden')return null;
 const panel=activePanel();
 if(panel==='accounts'&&account&&!$('gateway-controls').hidden)return [10000,showGatewayStatus];
 if(panel==='rules')return [12000,refreshRules];
 if(!live&&['inbox','overview'].includes(panel))return [10000,scheduleRefresh];
 return null;
}
function armPoll(immediate=false){
 clearTimeout(pollTimer);pollTimer=null;const task=pollTask();if(!task||pollRunning)return;
 pollTimer=setTimeout(async()=>{pollTimer=null;const next=pollTask();if(!next)return;pollRunning=true;try{await next[1]();}catch{}finally{pollRunning=false;armPoll();}},immediate?0:task[0]);
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(events&&!live&&!heartbeatTimer)connectEvents();scheduleRefresh();}armPoll(true);});
function connectEvents(){
 disconnectEvents();if($('dashboard').hidden||accountLoadFailed)return;
 const stream=new EventSource('/api/events?'+new URLSearchParams({account,overview:'1'}));events=stream;
 // Cover initial handshakes, browser-managed reconnects and half-open streams.
 // Heartbeats arrive every 15 seconds; a silent connection gets replaced.
 const resetHeartbeat=()=>{if(events!==stream)return;clearTimeout(heartbeatTimer);heartbeatTimer=setTimeout(()=>{
  if(events!==stream)return;connectEvents();showLiveStatus('重连中 · 定时补偿');scheduleRefresh();armPoll();
 },45000);};
 resetHeartbeat();
 stream.addEventListener('permissions',()=>{if(events!==stream)return;$('dashboard').hidden=true;disconnectEvents();resetPreview();resetConversation();location.reload();});
 stream.addEventListener('ready',()=>{if(events!==stream)return;live=true;resetHeartbeat();showLiveStatus('实时连接');scheduleRefresh();armPoll();});
 stream.addEventListener('heartbeat',()=>{if(events!==stream||!live)return;resetHeartbeat();});
 stream.addEventListener('change',()=>{if(events===stream)scheduleRefresh();});
 stream.addEventListener('overview',()=>{if(events===stream&&!document.querySelector('[data-panel="overview"]').hidden)scheduleRefresh();});
 stream.onerror=()=>{if(events!==stream)return;live=false;if(!heartbeatTimer)resetHeartbeat();void watchUpdate();showLiveStatus('重连中 · 定时补偿');armPoll();};
}
let bootIdentity='',pendingUpdate='',updateApplying=false,updateWatchBusy=false,updateWatchTimer;
function renderUpdate(version,update){
 const info=update||{};pendingUpdate=info.canApply?info.version||'':'';
 updateApplying=!!info.applying;
 const retry=$('retry-update');
 retry.hidden=!info.canRetry;retry.dataset.version=info.canRetry?info.version:'';
 const failures=info.failures||[];
 $('rollback-history').hidden=!failures.length;
 $('rollback-list').replaceChildren(...failures.slice().reverse().map(f=>element('p',
  [f.at?beijingTime(f.at):'此前',f.version,f.phase,f.code].filter(Boolean).join(' · '),'muted')));
 $('update-live').textContent=(info.state||'')+(info.version?' · '+info.version:'')+(info.cachedVersion?'（旧缓存 '+info.cachedVersion+' 不会自动安装）':'');
 if(version)$('installed-version').textContent=version;
 $('apply-update').hidden=!pendingUpdate;$('apply-update-top').hidden=!pendingUpdate;
 $('update-banner').hidden=!pendingUpdate&&!updateApplying&&!info.fullRequired&&!info.retryRequired&&!info.canRetry;
 $('update-banner').textContent=updateApplying?'正在安装，网页将自动刷新':pendingUpdate?'新版本 '+pendingUpdate:info.canRetry?'版本 '+info.version+' 已回退，请在更新维护中查看记录':info.fullRequired?'新版 '+info.version+' 需要完整安装包':info.retryRequired?'新版 '+info.version+' 下载失败，请重新检查':'';
 if(info.fullRequired&&/^\d+\.\d+\.\d+$/.test(info.version||'')){const a=document.createElement('a');a.href='https://github.com/popowk/AutoMsg/releases/tag/v'+info.version;a.target='_blank';a.rel='noopener noreferrer';a.textContent=' 下载完整安装包';$('update-banner').append(a);}
}
async function watchUpdate(){
 if(updateWatchBusy)return;
 let deadline;
 updateWatchBusy=true;const applyingAtStart=updateApplying,authAtStart=authRevision;
 try{
  if(document.visibilityState==='hidden'&&!updateApplying)return;
  deadline=requestSignals.timeout(updateApplying?1500:3500);
  const r=await fetch('/api/auth',{cache:'no-store',signal:deadline});
  if(!r.ok)return;const a=await r.json();if(authAtStart!==authRevision)return;
  if(a.user&&typeof signedUser!=='undefined'&&signedUser&&(a.user.id!==signedUser.id||a.user.revision!==signedUser.revision||a.user.role!==signedUser.role||a.user.username!==signedUser.username)){$('dashboard').hidden=true;location.reload();return;}
  if(a.authenticated===false&&!$('dashboard').hidden&&!updateApplying){try{sessionStorage.setItem('automsg.sessionExpired','1');}catch{}location.reload();return;}
  if(bootIdentity&&a.bootId&&a.bootId!==bootIdentity){
   if(hasUnsavedWork()&&!updateApplying&&!confirm('后台已经重启。刷新网页会丢失未保存的修改，是否刷新？')){bootIdentity=a.bootId;return;}
   location.reload();return;
  }
  if(a.bootId)bootIdentity=a.bootId;
  if(!applyingAtStart&&updateApplying)return;
  renderUpdate(a.version,a.update);
 }catch{}finally{
  requestSignals.release?.(deadline);
  updateWatchBusy=false;clearTimeout(updateWatchTimer);updateWatchTimer=null;
  if(document.visibilityState!=='hidden'||updateApplying)updateWatchTimer=setTimeout(watchUpdate,updateApplying?350:8000);
 }
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='visible')void watchUpdate();
 else if(!updateApplying){clearTimeout(updateWatchTimer);updateWatchTimer=null;}
});
function startUpdateWatch(){clearTimeout(updateWatchTimer);void watchUpdate();}
const confirmInstall=action(async()=>{
 if(!pendingUpdate||updateApplying||$('apply-update').disabled)return;
 if(!confirm((hasUnsavedWork()?'未保存的修改或回复草稿将丢失。':'')+'确认安装 '+pendingUpdate+'？正在发送的消息将先处理完，网页会自动刷新。'))return;
 const requested=pendingUpdate;
 $('apply-update').disabled=true;$('apply-update-top').disabled=true;
 try{
  const r=await api('update-apply',{version:requested},{},'');
  if(!r.ok)throw Error(r.error||'无法安装更新');
  // Acceptance only starts draining; the host may abandon installation if busy.
  // Keep drafts until a successful restart actually reloads the page.
  renderUpdate('',{applying:true,version:requested,state:'正在安装更新'});
  startUpdateWatch();
 }finally{$('apply-update').disabled=false;$('apply-update-top').disabled=false;}
});
$('apply-update').onclick=confirmInstall;$('apply-update-top').onclick=confirmInstall;

async function loadUpdateSettings(){const auth=authRevision;if(configDrafts.has('update'))return;const r=await globalApi('update-settings');if(auth!==authRevision||configDrafts.has('update'))return;$('update-proxy').value=r.proxy||'';$('update-automatic').checked=r.automatic===true;configSaved('update');$('vault-status').textContent=r.secureStorage?'系统加密存储已启用':'系统加密存储未启用';}
let runtimeHealthRequest=0;
async function loadRuntimeHealth(){
 const auth=authRevision,request=++runtimeHealthRequest,control=$('runtime-health-refresh');control.disabled=true;
 try{
  const d=await globalApi('system-diagnostics');if(auth!==authRevision||request!==runtimeHealthRequest)return;
  const box=$('runtime-health'),r=d.runtime||{},h=d.reception||{},bytes=n=>Number.isFinite(n)?(n/1048576).toFixed(1)+' MB':'未知',count=n=>n===1001?'1000+':String(n??'—');
  const duration=n=>Number.isFinite(n)?Math.floor(n/3600)+' 小时 '+Math.floor(n%3600/60)+' 分钟':'未知';
  const metrics=element('div','','runtime-health-metrics');
  for(const [name,value] of [['运行时长',duration(r.uptimeSeconds)],['进程内存',bytes(r.rssBytes)],['JS 堆',bytes(r.heapUsedBytes)+' / '+bytes(r.heapTotalBytes)],['累计 CPU 时间',Number.isFinite(r.cpuSeconds)?r.cpuSeconds+' 秒':'未知'],['可用磁盘',bytes(r.freeDiskBytes)],['已加载账号',h.loadedServices??'—']]){
   const item=element('div','','runtime-health-metric');item.append(element('small',name,'muted'),element('strong',String(value)));metrics.append(item);
  }
  const rows=element('div','','runtime-health-accounts');
  for(const a of h.accounts||[]){
   const q=a.queue,row=element('div','','runtime-health-account'),title=element('strong',a.label||'账号 '+a.index);
   row.append(title,element('span',[a.kind,a.state,a.expected?'监控中':'未启用监控','数据库 '+bytes(a.databaseBytes),'WAL '+bytes(a.walBytes)].join(' · '),'muted'));
   if(q){row.append(element('span','接待待处理 '+count(q.pending)+' · 翻译待处理 '+count(q.translations)+' · Webhook 1 '+count(q.webhook.primary.pending)+' 待发送 / '+count(q.webhook.primary.retry)+' 待重试 · Webhook 2 '+count(q.webhook.secondary.pending)+' / '+count(q.webhook.secondary.retry)));if(q.oldestPendingAgeMs!==null)row.append(element('small','最早积压 '+Math.floor(q.oldestPendingAgeMs/60000)+' 分钟'+(q.lastError?' · 最近异常 '+beijingTime(q.lastError):''),'muted'));}
   else row.append(element('small',a.diagnosticError?'队列读取异常':'未加载，队列未知','muted'));
   if(a.sync?.history){const hist=a.sync.history,ingest=a.sync.ingest;row.append(element('small','历史同步 '+hist.batches+' 批 / '+hist.received+' 条 · '+(hist.latest?'已收到最新批次标记':hist.waiting?'等待同步':'未确认完整性'),'muted'));if(ingest)row.append(element('small','本地入库待重试 '+ingest.pending+' · 失败次数 '+ingest.failures+' · 超限未缓存 '+ingest.dropped+' · '+({durable:'加密恢复缓存',memory:'仅内存',unreadable:'恢复缓存损坏（保留原文件）',write_failed:'恢复缓存写入失败'}[ingest.storage]||'缓存状态未知'),'muted'));}
   rows.append(row);
  }
  if(!rows.childElementCount)rows.textContent='暂无账号';
  const clouds=Object.entries(d.cloud||{}).map(([k,v])=>({speech:'语音',translation:'翻译',intent:'意向'}[k]||k)+'：'+({available:'可用',unverified:'未验证',disabled:'未启用',cooldown:'暂停',recovering:'待恢复',checking:'检查中',budget_exhausted:'预算用尽',budget_unavailable:'用量文件异常'}[v.state]||v.state)+(v.budget?' '+v.budget.used+' / '+v.budget.limit:''));
  const alerts=h.accountAlerts||{};
  box.replaceChildren(metrics,element('p','账号异常通知：Webhook 1 '+count(alerts.primary?.pending)+' · Webhook 2 '+count(alerts.secondary?.pending),'muted'),element('p',clouds.join(' · '),'muted'),rows,element('small','采样时间 '+beijingTime(d.checkedAt),'muted'));
 }finally{if(request===runtimeHealthRequest)control.disabled=false;}
}
$('runtime-health-refresh').onclick=action(loadRuntimeHealth);
$('system-diagnostics').onclick=action(async()=>downloadJson('automsg-diagnostics.json',await globalApi('system-diagnostics')));
async function saveUpdateSettings(){
 const proxy=$('update-proxy'),automatic=$('update-automatic'),control=$('save-update-settings');
 if(control.disabled)throw Error('正在保存更新设置');
 proxy.disabled=automatic.disabled=control.disabled=true;
 try{await globalApi('update-settings',{proxy:proxy.value.trim(),automatic:automatic.checked});configSaved('update');}
 finally{proxy.disabled=automatic.disabled=control.disabled=false;}
}
$('save-update-settings').onclick=action(async()=>{await saveUpdateSettings();$('error').textContent='已保存';});
async function checkForUpdate(retry){
 const check=$('check-update'),again=$('retry-update'),version=again.dataset.version;
 if(check.disabled||again.disabled)return;
 if(retry&&(!version||!confirm('重新下载并校验 '+version+'？校验通过后仍需手动确认安装。')))return;
 if(configDrafts.has('update')&&!confirm('保存更新设置后检查更新？'))return;
 check.disabled=again.disabled=true;
 const box=$('update-result');box.replaceChildren();
 try{
  if(configDrafts.has('update'))await saveUpdateSettings();
  if(retry)await globalApi('update-retry',{version});
  else{
   const r=await globalApi('update-check',{});
   if(r.state==='available'&&r.url){
    const link=document.createElement('a');link.href=r.url;link.target='_blank';link.rel='noopener noreferrer';
    link.textContent='完整安装包 '+r.version;box.append(link);
   }else if(r.state==='error')box.textContent='完整安装包查询失败';
  }
 }finally{check.disabled=again.disabled=false;startUpdateWatch();}
}
$('check-update').onclick=action(()=>checkForUpdate(false));
$('retry-update').onclick=action(()=>checkForUpdate(true));
let previewURL='',qrURL='',previewController=null,qrController=null,monitorRequest=0;
function showNetworkFields(){const enabled=$('network-mode').value==='proxy';$('network-profile-label').hidden=!enabled;$('network-url-label').hidden=!enabled||!!$('network-profile').value;$('network-url').disabled=!enabled||!!$('network-profile').value;}
async function loadProxyList(selected=$('network-profile').value,preloaded){
 const current=snapshot(),result=preloaded??await api('proxies');if(!isCurrent(current))return;const sel=$('network-profile');sel.replaceChildren(new Option('自定义地址',''));for(const p of result.items)sel.add(new Option(p.label+' · '+p.address,p.id));sel.value=selected;
 const root=$('proxy-list');root.replaceChildren();
 for(const p of result.items){const status=element('span');entry(root,[element('span',p.label+' · '+p.address+' · '+p.accounts+' 个账号'),button('检测',e=>{const control=e.currentTarget;return action(async()=>{if(control.disabled)return;control.disabled=true;status.textContent='检测中…';try{const r=await api('proxy-check',{id:p.id});status.textContent=r.ok?[r.ip,r.country,r.latencyMs+' ms'].join(' · '):r.reason==='xray_runtime_unavailable'?'VLESS 内核下载或安装失败，请检查更新下载代理':'连接失败';}catch(err){status.textContent='检测失败';throw err;}finally{control.disabled=false;}})(e);}),button('删除',action(async()=>{if(!confirm('删除未绑定代理？'))return;await api('proxy-delete',{id:p.id});await loadProxyList();}),{disabled:!!p.accounts}),status]);}
 showNetworkFields();
}
$('network-profile').onchange=showNetworkFields;
$('proxy-form').onsubmit=action(async()=>{await api('proxy-add',{label:$('proxy-name').value,url:$('proxy-address').value});$('proxy-name').value='';$('proxy-address').value='';await loadProxyList();});
$('network-mode').onchange=showNetworkFields;
$('network-check').onclick=action(async()=>{const current=snapshot(),control=$('network-check');if(control.disabled)return;control.disabled=true;$('network-result').textContent='正在检测已保存的网络配置…';try{const r=await api('network-check',{});if(isCurrent(current))$('network-result').textContent=r.ok?[r.ip,r.country,r.region,r.city,r.isp,Number.isFinite(r.latencyMs)?r.latencyMs+' ms':''].filter(Boolean).join(' · '):r.reason==='xray_runtime_unavailable'?'VLESS 内核下载或安装失败，请检查更新下载代理':'出口检测失败，请检查代理配置或网络';}finally{if(isCurrent(current))control.disabled=false;}});
for(const btn of document.querySelectorAll('[data-gateway]'))btn.onclick=action(async()=>{const command=btn.dataset.gateway;if(command==='logout'&&!confirm('退出 WhatsApp 扫码会话？'))return;const current=account,r=await api('gateway-action',{command});if(current===account)$('gateway-state').textContent=r.ok?'操作已提交':'操作失败 HTTP '+r.status;});
async function fetchPreviewBlob(url,controller,timeout,unavailable){
 const deadline=requestSignals.timeout(timeout),signal=requestSignals.any([controller.signal,deadline]);
 try{
  const response=await fetch(url,{signal});
  if(!response.ok){try{await response.body?.cancel?.();}catch{}throw Error(unavailable);}
  const blob=await response.blob();
  if(signal.aborted)throw Error('读取已取消');
  return blob;
 }catch(err){if(deadline.aborted&&!controller.signal.aborted)throw Error('读取超时，请重试');throw err;}
 finally{requestSignals.release?.(signal);requestSignals.release?.(deadline);}
}
function clearQR(){
 monitorRequest++;qrController?.abort();qrController=null;
 const image=$('gateway-qr-image');image.hidden=true;image.removeAttribute('src');if(qrURL)URL.revokeObjectURL(qrURL);qrURL='';
}
function qrAvailable(){return !!account&&activePanel()==='accounts'&&!$('gateway-controls').hidden&&document.visibilityState!=='hidden';}
async function showGatewayStatus(){
 if(!qrAvailable())return;
 const current=snapshot(),request=++monitorRequest,r=await api('gateway-monitor',undefined,{},current.account);
 if(!isCurrent(current)||request!==monitorRequest||!qrAvailable())return;
 $('gateway-state').textContent=connectionState(r.state)+(r.nextRetryAt?' · 下次尝试 '+beijingTime(r.nextRetryAt):r.lastRestart?' · 重连 '+r.lastRestart:'');const sync=r.historySync;if(sync)$('gateway-state').textContent+=' · '+(sync.waiting?'同步历史中':sync.batches?'历史已接收 '+sync.received+' 条':'等待历史下发');$('gateway-state').title=sync?(sync.batches?'本次连接历史下发 '+sync.received+' 条原始记录 · '+sync.batches+' 批 · 最近 '+beijingTime(sync.lastAt)+(sync.latest?' · 平台标记最新批次':''):'尚未收到历史同步批次')+'；不代表全部手机记录已恢复':'';
 if(r.state!=='SCAN_QR_CODE')clearQR();else if(!qrController)await showQR().catch(()=>{});
}
async function showQR(){
 if(!qrAvailable())return;
 qrController?.abort();const controller=new AbortController();qrController=controller;const current=snapshot(),stillCurrent=()=>qrController===controller&&isCurrent(current)&&qrAvailable()&&!controller.signal.aborted;
 try{
  const b=await fetchPreviewBlob('/api/gateway-qr?'+new URLSearchParams({account:current.account}),controller,20000,'二维码暂不可用，请先启动会话');if(!stillCurrent())return;if(qrURL)URL.revokeObjectURL(qrURL);qrURL=URL.createObjectURL(b);const image=$('gateway-qr-image');image.src=qrURL;image.hidden=false;
 }catch(err){if(stillCurrent())throw err;}finally{if(qrController===controller)qrController=null;}
}
$('gateway-qr').onclick=action(showQR);
function clearPreviewTools(){
 const download=$('preview-download'),zoom=$('preview-zoom');
 download.hidden=zoom.hidden=true;download.href='';download.download='';zoom.onclick=null;
}
function setupMediaPreview(el,name){
 const download=$('preview-download');
 download.href=previewURL;download.download=name||'attachment';download.hidden=false;
 download.textContent=el.tagName==='IMG'?'下载原图':'下载文件';
 if(el.tagName!=='IMG'){el.controls=true;return;}
 el.alt=name||'图片';
 const zoom=$('preview-zoom'),root=$('preview-content');
 zoom.hidden=false;
 const fit=actual=>{
  el.className=actual?'original-size':'fit-size';
  zoom.textContent=actual?'适应窗口':'原始尺寸';el.title=zoom.textContent;
 };
 const toggle=()=>{
  const actual=el.className!=='original-size';
  fit(actual);
  root.scrollLeft=actual?Math.max(0,(root.scrollWidth-root.clientWidth)/2):0;
  root.scrollTop=actual?Math.max(0,(root.scrollHeight-root.clientHeight)/2):0;
 };
 fit(false);el.onclick=zoom.onclick=toggle;
}
function resetPreview(){
 clearPreviewTools();previewController?.abort();previewController=null;
 if(previewURL)URL.revokeObjectURL(previewURL);previewURL='';
 $('preview-content').replaceChildren();const dialog=$('preview-dialog');if(dialog.open)dialog.close();
}
async function isPreviewPDF(blob){
 return blob.type==='application/pdf'&&await blob.slice(0,5).text()==='%PDF-';
}
async function previewFile(url,name){
 previewController?.abort();const controller=new AbortController();previewController=controller;
 const current=snapshot(),panel=activePanel(),stillCurrent=()=>previewController===controller&&isCurrent(current)&&activePanel()===panel&&!controller.signal.aborted;
 try{
  const b=url instanceof Blob?url:await fetchPreviewBlob(url,controller,90000,'附件不可用');if(!stillCurrent())return;
  if(previewURL)URL.revokeObjectURL(previewURL);previewURL=URL.createObjectURL(b);const root=$('preview-content');clearPreviewTools();root.replaceChildren();$('preview-title').textContent=name;
  const kind=/^(image\/(?:png|jpeg|webp)|video\/mp4|audio\/(?:ogg|mpeg|mp4|aac|amr|wav|x-wav|webm))$/.exec(b.type);
  if(kind){const el=document.createElement(b.type.startsWith('image/')?'img':b.type.startsWith('video/')?'video':'audio');el.src=previewURL;setupMediaPreview(el,name);root.append(el);}
  else if(await isPreviewPDF(b)){if(!stillCurrent())return;const frame=document.createElement('iframe');frame.className='pdf-preview';frame.title='PDF 在线预览';frame.src=previewURL;const actions=element('div','','pdf-preview-actions'),open=document.createElement('a'),download=document.createElement('a');open.href=previewURL;open.target='_blank';open.rel='noopener noreferrer';open.textContent='新窗口打开';download.href=previewURL;download.download=name;download.textContent='下载 PDF';actions.append(open,download);root.append(frame,actions);}
  else{if(!stillCurrent())return;const link=document.createElement('a');link.href=previewURL;link.download=name;link.textContent='下载文件（不支持内联预览）';root.append(link);}
  const dialog=$('preview-dialog');if(!dialog.open)dialog.showModal();
 }catch(err){if(stillCurrent())throw err;}finally{if(previewController===controller)previewController=null;}
}
$('preview-close').onclick=resetPreview;
$('preview-dialog').oncancel=e=>{e.preventDefault();resetPreview();};
let backupWrite=null;
async function mutateBackup(scope,path,payload,refresh){
 if(backupWrite||!isCurrent(scope)||!scope.account)return;
 const job={scope};backupWrite=job;
 const root=$('backup-list'),create=$('create-backup');root.inert=true;create.disabled=true;
 try{
  const result=await api(path,payload,{},scope.account);
  if(isCurrent(scope))await refresh(result);
 }finally{
  if(backupWrite===job){backupWrite=null;root.inert=false;create.disabled=false;}
 }
}
async function loadBackups(preloaded){
 const current=snapshot(),result=preloaded??await api('backups');if(!isCurrent(current))return;
 const root=$('backup-list');root.replaceChildren();
 for(const b of result.items){entry(root,[element('span',beijingTime(b.created)+' · '+(b.size/1048576).toFixed(2)+' MB'),button('合并恢复',action(async()=>{if(!confirm('合并缺失历史、资料、素材及规则？当前记录不覆盖，新增规则默认停用。'))return;await mutateBackup(current,'backup-restore',{id:b.id},async r=>{await loadAccount();if(account===current.account)$('error').textContent='恢复 '+r.restored+' 条记录，新增 '+r.addedRules+' 条停用规则';});}),{disabled:!archivedAccount}),button('删除备份',action(async()=>{if(!confirm('删除该备份？'))return;await mutateBackup(current,'backup-delete',{id:b.id},()=>loadBackups());}))]);}
 if(!result.items.length)root.textContent='暂无备份';
}
$('archive-account').onclick=action(async()=>{if(hasUnsavedWork()&&!confirm('未保存的修改或回复草稿将丢失，继续？'))return;const archived=!archivedAccount;if(!confirm(archived?'停用后停止接收与自动回复，保留历史资料。':'启用账号？自动回复仍需手动开启。'))return;await api('archive',{archived});await loadAccounts();await loadAccount();});
let deleteTarget='';
$('delete-account').onclick=()=>{
 if(!account)return;
 deleteTarget=account;$('delete-password').value='';$('delete-confirm').checked=false;$('delete-result').textContent='';
 $('delete-target').textContent='账号：'+($('account-select').selectedOptions[0]?.textContent||account);
 $('delete-account-dialog').showModal();
};
$('delete-cancel').onclick=()=>$('delete-account-dialog').close();
$('delete-account-form').onsubmit=async e=>{
 e.preventDefault();if(!deleteTarget||!$('delete-confirm').checked)return;
 const target=deleteTarget,submit=$('delete-submit');
 submit.disabled=true;$('delete-cancel').disabled=true;$('delete-result').textContent='正在删除…';
 try{
  const r=await api('account-delete',{password:$('delete-password').value,confirmation:'DELETE'},{},target);
  $('delete-account-dialog').close();$('delete-password').value='';deleteTarget='';
  if(target===account){account='';dirty=false;}
  await loadAccounts();await loadAccount();
  $('error').textContent=r.cleanupPending?'账号已删除，但本地暂存文件清理失败，请检查应用数据目录':'账号已删除';
 }catch(err){$('delete-result').textContent=err.message;}finally{submit.disabled=false;$('delete-cancel').disabled=false;}
};
let portableWork=false;
async function withPortableWork(task){
 if(portableWork)return;
 portableWork=true;
 const controls=['portable-export','portable-import','migration-import'].map($);
 for(const control of controls)control.disabled=true;
 try{await task();}finally{portableWork=false;for(const control of controls)control.disabled=false;}
}
async function portableRequest(path,body,scope='',binary=true){
 const signal=requestSignals.timeout(180000);
 let response,value;
 try{
  response=await fetch('/api/'+path+'?'+new URLSearchParams(scope?{account:scope}:{}),{method:'POST',headers:{'Content-Type':binary?'application/octet-stream':'application/json'},body,signal});
  value=response.ok&&path==='portable-export'?await response.blob():await response.json();
 }catch{throw Error(signal.aborted?'备份操作超时，结果未确认，请核对后再试':'连接或响应异常，备份操作结果未确认，请核对后再试');}
 finally{requestSignals.release?.(signal);}
 if(!response.ok)throw Error(value?.error||'备份操作失败（HTTP '+response.status+'）');
 if(path!=='portable-export'&&(!value||typeof value!=='object'||!Number.isInteger(value.inserted)||!Number.isInteger(value.addedRules)||(path==='portable-import-new'&&typeof value.phone!=='string')))throw Error('备份响应异常，结果未确认，请核对后再试');
 return value;
}
function portableBody(file,password){
 const header=new Uint8Array(2);new DataView(header.buffer).setUint16(0,password.length);
 return new Blob([header,password,file]);
}
$('portable-export').onclick=action(()=>withPortableWork(async()=>{
 const current=snapshot(),input=$('portable-password'),password=input.value;if(!current.account||password.length<8)throw Error('请选择账号并输入至少 8 个字符的备份密码');
 const blob=await portableRequest('portable-export',JSON.stringify({password}),current.account,false);
 downloadBlob('AutoMsg-'+beijingTime(Date.now()).slice(0,10)+'.amsg',blob);
 if(isCurrent(current)&&input.value===password)input.value='';
}));
async function importPortable(createNew){
 const current=snapshot(),input=$(createNew?'migration-file':'portable-file'),secret=$(createNew?'migration-password':'portable-password'),file=input.files[0],original=secret.value,password=new TextEncoder().encode(original);
 try{
  if(!file||file.size>64*1024*1024||password.length<8||password.length>1024||(!createNew&&(!current.account||!archivedAccount)))throw Error(createNew?'请选择有效备份文件及密码':'请选择空白停用账号、有效备份文件及密码');
  if(!createNew&&hasUnsavedWork())throw Error('请先保存当前修改，再导入备份');
  if(!confirm(createNew?'新建停用账号并导入历史资料？不会迁移登录凭据或自动回复历史消息。':'确认备份来自同一 WhatsApp 账号？仅导入空白停用账号，所有恢复规则默认停用。'))return;
  const result=await portableRequest(createNew?'portable-import-new':'portable-import',portableBody(file,password),createNew?'':current.account);
  if(isCurrent(current)){
   if(secret.value===original)secret.value='';
   if(input.files[0]===file)input.value='';
   if(createNew){if(!hasUnsavedWork()){account=result.phone;await loadAccounts();await loadAccount();}else await loadAccounts();}
   else if(!hasUnsavedWork())await loadAccount();
  }else if(createNew)await loadAccounts();
  $('error').textContent=(createNew?'迁移完成：':'导入 ')+result.inserted+' 条记录，新增 '+result.addedRules+' 条停用规则'+(createNew?'。请在账号管理中选择迁移账号并重新扫码。':'');
 }finally{password.fill(0);}
}
$('portable-import').onclick=action(()=>withPortableWork(()=>importPortable(false)));
$('migration-import').onclick=action(()=>withPortableWork(()=>importPortable(true)));
$('create-backup').onclick=action(async()=>{await mutateBackup(snapshot(),'backup',{},()=>loadBackups());});
$('refresh-backups').onclick=action(loadBackups);
function bindStatusToast(wrapper,status,close,{Observer=MutationObserver,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 let timer=null,revision=0,hovering=false,focused=false,returnFocus=null;
 function refresh(restore=false){
  if(timer!==null){clearTimer(timer);timer=null;}
  const version=++revision,text=status.textContent;
  wrapper.hidden=!text.trim();
  if(!text.trim()){
   if(restore&&wrapper.contains(document.activeElement)&&returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
   close.hidden=true;hovering=false;focused=false;returnFocus=null;
   return;
  }
  const first=close.hidden;
  close.hidden=false;
  if(first)hovering=wrapper.matches(':hover');
  if(hovering||focused)return;
  const success=/^已(?:发送|保存|复制|删除|上传|确认|解除)/u.test(text)&&!/失败|未确认|请核对/u.test(text);
  timer=setTimer(()=>{
   if(version!==revision||status.textContent!==text||hovering||focused)return;
   timer=null;status.textContent='';refresh();
  },success?4500:12000);
 }
 wrapper.addEventListener('mouseenter',()=>{hovering=true;refresh();});
 wrapper.addEventListener('mouseleave',()=>{hovering=false;refresh();});
 wrapper.addEventListener('focusin',e=>{if(!wrapper.contains(e.relatedTarget))returnFocus=e.relatedTarget;focused=true;refresh();});
 wrapper.addEventListener('focusout',e=>{if(!wrapper.contains(e.relatedTarget)){focused=false;refresh();}});
 close.addEventListener('click',()=>{status.textContent='';refresh(true);});
 new Observer(()=>refresh()).observe(status,{childList:true,characterData:true,subtree:true});
 refresh();
}
bindStatusToast($('status-toast'),$('error'),$('status-toast-close'));
function cancelConversationCopy(){
 conversationCopyEpoch++;
 $('copy-conversation-text').value='';
 if($('copy-conversation-dialog').open)$('copy-conversation-dialog').close();
}
async function writeConversationClipboard(text,stillCurrent){
 try{
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return true;}
 }catch{}
 if(!stillCurrent())return false;
 const active=document.activeElement,field=document.createElement('textarea');
 field.readOnly=true;field.value=text;field.className='clipboard-scratch';
 document.body.append(field);field.select();
 try{return document.execCommand('copy');}
 catch{return false;}
 finally{field.remove();active?.focus({preventScroll:true});}
}
$('copy-conversation-dialog').onclose=()=>{$('copy-conversation-text').value='';};
$('copy-conversation').onclick=action(async()=>{
 const control=$('copy-conversation'),scope=snapshot(),phone=selectedCustomer,epoch=conversationCopyEpoch;
 const stillCurrent=()=>epoch===conversationCopyEpoch&&isCurrent(scope)&&phone===selectedCustomer&&activePanel()==='inbox'&&!$('dashboard').hidden&&!$('conversation').hidden&&!$('conversation').inert;
 if(!phone||control.disabled||!stillCurrent())return;
 control.disabled=true;
 try{
  let data;
  try{data=await api('conversation-original',undefined,{phone},scope.account);}
  catch(err){if(stillCurrent())throw err;return;}
  if(!stillCurrent())return;
  if(!data.text){$('error').textContent='这段对话没有可复制的原文';return;}
  const copied=await writeConversationClipboard(data.text,stillCurrent);
  if(!stillCurrent())return;
  if(copied){$('error').textContent='已复制 '+data.count+' 条对话原文';return;}
  const field=$('copy-conversation-text');
  field.value=data.text;$('copy-conversation-dialog').showModal();field.focus();field.select();
 }finally{control.disabled=false;}
});
tab('inbox');
function pendingNotificationTarget(){
 return /^#target=(v1\.[A-Za-z0-9_-]{38,1600}|s\.[a-f0-9]{64})$/.exec(location.hash)?.[1]||'';
}
let pendingCode=null;
function pendingLink(){
 try{return pendingCode||JSON.parse(sessionStorage.getItem('automsg.notification')||'null');}catch{return pendingCode;}
}
function rememberLink(data){
 pendingCode=data;
 try{if(data)sessionStorage.setItem('automsg.notification',JSON.stringify(data));else sessionStorage.removeItem('automsg.notification');}catch{}
}
async function consumeNotificationLink(){
 const match=/^#([A-Za-z0-9_-]{21}[AQgw])$/.exec(location.hash)||/^#c=([A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])\.(v1\.[A-Za-z0-9_-]{38,1600})$/.exec(location.hash)||/^#chat=([a-f0-9]{64})(?:&target=(v1\.[A-Za-z0-9_-]{38,1600}))?$/.exec(location.hash);
 if(!match)return null;
 const [,token,target]=match;
 history.replaceState(null,'',location.pathname+location.search+(target?'#target='+target:''));
 rememberLink(target?{token,target}:{token});
 return null;
}
async function openNotificationConversation(){
 if($('dashboard').hidden)return false;
 const locator=pendingNotificationTarget(),link=pendingLink();
 if(!locator&&!link)return false;
 let target;
 try{
  target=link?await globalApi('notification-login',link):await globalApi('notification-target',{target:locator});
 }catch(error){
  if(error.status===401){location.reload();return false;}
  if([403,404].includes(error.status)){
   rememberLink(null);
   if(signedUser?.role==='operator'&&selectedCustomer){resetConversation();await loadAccounts();await loadAccount();}
  }
  throw error;
 }
 if(target?.assigned){
  signedUser=target.user;
  const previous=account;
  await loadAccounts();
  if(previous!==account&&account===target.account)await loadAccount();
 }
 if(!target?.ok)return false;
 if(!accountChoices.some(a=>a.phone===target.account&&!a.archived))throw Error('客户对话或账号已不可用');
 if(account!==target.account)await choose(target.account);
 if(account!==target.account||accountLoadFailed)return false;
 tab('inbox');await openConversation(target.phone);
 if(selectedCustomer!==target.phone||$('conversation').inert)return false;
 rememberLink(null);
 if(locator&&pendingNotificationTarget()===locator)history.replaceState(null,'',location.pathname+location.search);
 return true;
}
action(async()=>{try{
 await consumeNotificationLink();
 await init();
 await openNotificationConversation();
}finally{startUpdateWatch();}})();
window.addEventListener('hashchange',action(async()=>{
 if(!/^#(?:(?:chat|c)=|[A-Za-z0-9_-]{21}[AQgw]$)/.test(location.hash))return;
 await consumeNotificationLink();
 if($('dashboard').hidden)await init();
 await openNotificationConversation();
}));

// Follow the visible WebView when the keyboard opens or its toolbar collapses.
function fitMobileChat(){
 const view=window.visualViewport,box=$('inbox-workspace');
 if(!view||view.scale!==1||window.innerWidth>760)return;
 const log=$('chat-history'),bottom=log.scrollHeight-log.scrollTop-log.clientHeight<32;
 box.style.setProperty('--chat-height',Math.floor(view.height)+'px');
 box.style.setProperty('--chat-offset',Math.round(view.offsetTop)+'px');
 box.classList.toggle('short-chat',view.height<460);
 if(bottom&&box.classList.contains('has-conversation'))log.scrollTop=log.scrollHeight;
}
// Measure the actual toolbar, including wrapped account controls and the in-app browser.
function fitMobileInbox(){
 const box=$('inbox-workspace');
 if(window.innerWidth>760||!box.offsetWidth||box.classList.contains('has-conversation'))return;
 const viewport=window.visualViewport;
 if(viewport&&viewport.scale!==1)return;
 const height=(viewport?.height||window.innerHeight)-box.getBoundingClientRect().top-window.scrollY-8;
 box.style.setProperty('--list-height',Math.max(240,Math.floor(height))+'px');
}
if(window.ResizeObserver){
 const observer=new ResizeObserver(fitMobileInbox);
 for(const el of [document.querySelector('.topbar'),$('nav'),$('inbox-view-switch'),$('inbox-workspace'),$('counts').closest('.page-heading')])if(el)observer.observe(el);
}
window.addEventListener('resize',fitMobileInbox);
window.visualViewport?.addEventListener('resize',fitMobileInbox);
fitMobileInbox();
window.visualViewport?.addEventListener('resize',fitMobileChat);
window.visualViewport?.addEventListener('scroll',fitMobileChat);
fitMobileChat();

$('assign-customer').onclick=action(async()=>{
 const scope=snapshot(),phone=selectedCustomer,dialog=$('assignment-dialog');
 const current=()=>signedUser?.role==='admin'&&!archivedAccount&&isCurrent(scope)&&selectedCustomer===phone;
 if(!phone||!current()||dialog.open)return;
 const {operators,ids}=await api('customer-assignment',undefined,{phone},scope.account);
 if(!current()||dialog.open)return;
 const select=$('transfer-operator'),submit=$('transfer-submit'),cancel=$('transfer-cancel'),error=$('transfer-error');
 const names=operators.filter(u=>ids.includes(u.id)).map(u=>u.username);
 const unassign=$('transfer-unassign');
 unassign.hidden=!ids.length;
 unassign.textContent=ids.length>1?'取消全部分配':'取消分配';
 $('assignment-title').textContent=ids.length?'管理客户分配':'分配客户';
 $('transfer-customer').textContent=$('conversation-title').textContent;
 $('transfer-current').textContent='当前分配：'+(names.join('、')||'未分配');
 $('transfer-note').textContent=!operators.length?'请先在用户管理中添加普通用户。':ids.length?'转交后，仅所选普通用户可以访问此客户。聊天记录不变。':'所选用户将获得此客户的聊天权限，并占用一次自动分配名额。';
 select.replaceChildren(new Option(operators.length?'请选择普通用户':'暂无普通用户',''),...operators.map(u=>new Option(u.username,u.id)));
 select.disabled=!operators.length;
 error.textContent='';submit.textContent=ids.length?'确认转交':'确认分配';
 select.onchange=()=>{submit.disabled=!select.value||(ids.length===1&&ids[0]===select.value);};
 select.onchange();
 let saving=false;
 cancel.onclick=()=>dialog.close();
 dialog.oncancel=e=>{if(saving)e.preventDefault();};
 async function saveAssignment(clear){
  if(saving||(clear ? !ids.length : submit.disabled))return;
  if(!current()){error.textContent='当前会话已变更，请重新打开分配窗口';return;}
  if(clear&&!confirm('确认取消 '+names.join('、')+' 对此客户的访问权限？聊天记录会保留，之后只能由管理员重新分配。'))return;
  const change=clear?{unassign:true}:{id:select.value};
  const message=clear?'已取消分配':'客户已分配给 '+select.selectedOptions[0].textContent;
  saving=submit.disabled=cancel.disabled=select.disabled=unassign.disabled=true;
  try{
   await api('customer-assignment',{phone,expected:ids,...change},{},scope.account);
   dialog.close();
  }catch(err){error.textContent=err.message;return;}
  finally{saving=cancel.disabled=unassign.disabled=false;select.disabled=!operators.length;select.onchange();}
  if(current()){
   $('error').textContent=message;
   try{await loadConversation('refresh');}catch(err){$('error').textContent=message+'，刷新失败：'+err.message;}
  }
 }
 unassign.onclick=()=>saveAssignment(true);
 $('transfer-form').onsubmit=e=>{e.preventDefault();return saveAssignment(false);};
 dialog.showModal();
});

// An explicit account-scoped workflow. No reply, read receipt or notification
// endpoint is used for history review, labeling or offline comparison.
const learningUI=(()=>{
 const labels={purchase:'采购',distributor:'申请代理',oem:'OEM/ODM',support:'技术支持',catalog:'产品目录',dealer:'寻找当地经销商',project:'工程项目咨询',technical:'售前技术参数',human:'其他 / 转人工'};
 const states={pending:'待审核',labeled:'已标注',active:'学习中',disabled:'已停用',validation:'验证集'};
 const reasons={low_score:'相似度不足',close_scores:'前两名分差不足',matched:'达到阈值',disagreement:'全文和请求句冲突',empty:'有效文本不足',busy:'并发已满',cancelled:'状态已变化',provider:'接口返回错误',invalid_response:'返回格式异常',rate_limit:'服务限流',quota:'服务额度不足',network:'请求超时或网络异常',cooldown:'服务冷却中',credentials:'认证失败',budget:'本地预算限制',disabled:'未启用'};
 const reviewReasons={suggested:'人工建议',manual:'与锁定分类不同',conflict:'意向冲突',uncertain:'模型未判定',handoff:'菜单转人工',unmatched:'未匹配',paused:'接管后未匹配'};
 const views={queue:[['priority','优先复核 · 近 7 天'],['queue','全部待复核'],['pending','人工建议'],['miss','未匹配或模型未判定']],all:[['all','全部来信'],['manual','客户已人工分类'],['uncategorized','人工回复后仍未分类'],['miss','未匹配或模型未判定']],library:[['library','全部标注'],['labeled','仅保存标注'],['active','已启用'],['validation','验证集']]};
 const dialog=$('learn-dialog'),form=$('learn-form'),root=$('learn-results'),status=$('learn-status'),selected=new Map();
 const admin=()=>signedUser?.role==='admin';
 let view='queue',page=1,sequence=0,editSequence=0,saving=false,replaySource='samples';
 const tag=(value,cls='')=>element('span',value,'learn-chip '+cls);
 const role=id=>labels[id]||'未判定';
 const metric=(label,value)=>{const box=element('div');box.append(element('small',label),element('strong',String(value??0)));return box;};
 function diagnosis(d){
  if(!d?.reason)return '旧记录未保存分数';
  return [reasons[d.reason]||'未判定',d.source==='sample'?'人工样本':d.source==='public'?'内置样本':'',
   d.first?role(d.first)+' '+d.score:'',d.second?role(d.second)+' '+d.runner:'',Number.isFinite(d.margin)?'分差 '+d.margin:'',d.excerpt?'请求句 '+role(d.excerpt):''].filter(Boolean).join(' · ');
 }
 function clear(){
  sequence++;editSequence++;replaySource='samples';selected.clear();if(dialog.open)dialog.close();
  $('learn-fields').replaceChildren();root.replaceChildren();$('learn-metrics').replaceChildren();$('learn-search').value='';status.textContent='';
  $('learn-actions').hidden=$('learn-pages').hidden=true;
 }
 function updateSelection(){
  $('learn-selected').disabled=!selected.size||archivedAccount;
  $('learn-selected').textContent=selected.size?'标注已选 '+selected.size+' 条':'批量标注';
 }
 function rowHeader(m){
  const h=element('div','','learn-meta');
  h.append(element('time',beijingTime(m.received)),tag(m.language||'未知语言'));
  if(m.reviewReason&&m.status!=='pending')h.append(tag(reviewReasons[m.reviewReason]||'待复核','enabled'));
  if(m.repeatCount>1)h.append(tag('同一客户重复 '+m.repeatCount+' 次'));
  if(m.status)h.append(tag(states[m.status]||m.status,m.status==='active'?'enabled':''));
  if(m.manual)h.append(tag('锁定 · '+m.category));
  if(m.mode==='ad'||m.mode==='menu')h.append(tag(m.mode==='ad'?'广告菜单':'普通菜单'));
  return h;
 }
 function renderRows(items){
  if(!items.length){root.append(element('p',view==='library'?'还没有已审核样本。在客户消息里纠正意向，或从历史来信中选取。':'当前筛选下没有来信。','learn-empty'));return;}
  for(const m of items){
   const line=element('article','','learn-row'),box=element('div','','learn-copy'),check=element('input'),actions=element('div','','learn-ops');
   check.type='checkbox';check.disabled=archivedAccount;check.setAttribute('aria-label','选择 '+beijingTime(m.received)+' 的来信');
   check.onchange=()=>{
    if(check.checked&&selected.size>=12){check.checked=false;$('error').textContent='每批最多标注 12 条';return;}
    if(check.checked)selected.set(m.id,m);else selected.delete(m.id);updateSelection();
   };
   const body=element('p',m.text,'learn-body');body.dir='auto';
   box.append(rowHeader(m),body,element('small',['原判断 '+(m.original||'未分类'),m.label?'人工标注 '+role(m.label):'',m.diagnostic?diagnosis(m.diagnostic):''].filter(Boolean).join(' · '),'muted'));
   const edit=button(m.status==='pending'?'审核':m.status?'编辑':'标注',action(()=>correct(m)),{disabled:archivedAccount});
   actions.append(edit);
   if(m.status==='active')actions.append(button('停用',action(()=>change(m,'disabled')),{disabled:archivedAccount}));
   if(m.status)actions.append(button('移除',action(()=>change(m,'remove')),{disabled:archivedAccount,cls:'text-danger'}));
   line.append(check,box,actions);root.append(line);
  }
 }
 async function change(m,next){
  if(!confirm(next==='remove'?'移除这条标注和样本向量？聊天记录及客户分类将保留。':'停用后，这条样本不再参与新来信判断。继续？'))return;
  const at=snapshot();await api('intent-learning',{items:[{id:m.id,phone:m.phone,revision:m.revision,status:next}]},{},at.account);
  if(isCurrent(at))await load();
 }
 function renderSignals(data){
  const [score,gap,learned]=data.thresholds;
  root.append(element('p','内置样本最低相似度 '+score+'，人工样本 '+learned+'，最小分差 '+gap+'。分数表示语义相似度，无法直接换算为正确率。','muted'));
  const chart=new Map();
  for(const {diagnostic:d} of data.signals){const k=reasons[d.reason]||'旧记录未区分';chart.set(k,(chart.get(k)||0)+1);}
  const legend=element('div','','learn-meta');for(const [key,n] of chart)legend.append(tag(key+' '+n));root.append(legend);
  for(const item of data.signals){
   const line=element('div','','learn-signal'),d=item.diagnostic;
   line.append(element('time',beijingTime(item.time)+' · '+item.duration_ms+' ms','muted'),element('span',diagnosis(d)));
   if(d.route)line.append(tag(({cloud_intent:'采用语义判断',ad_handoff:'广告转人工',menu_handoff:'菜单转人工',intent_confirmation:'二次确认',directory:'发送菜单'})[d.route]||'保留本地处理'));
   root.append(line);
  }
 }
 const contexts={first:'单条来信',menu:'普通菜单',ad:'广告菜单',paused:'人工接管'};
 function showCoverage(coverage){
  const line=element('div','','learn-meta');
  for(const [key,label] of Object.entries(contexts))if(key!=='paused'||coverage[key])line.append(tag(label+' · '+(coverage[key]?coverage[key]+' 条':'未覆盖')));
  root.append(line);
 }
 function renderLabeled({rows,summary,coverage}){
  status.textContent='最近 100 条仅保存标注的来信。只核对当前本地规则，不调用模型、不发送消息，也不计入验证集。';
  if(!rows.length){root.append(element('p','目前没有仅保存标注的来信。','learn-empty'));return;}
  const cards=element('div','','learn-summary');
  cards.append(metric('已核对',summary.total),metric('与标注一致',summary.matched),metric('意向不同',summary.different),metric('未判定',summary.unresolved));
  root.append(cards);
  showCoverage(coverage);
  root.append(element('p','优先显示有差异且配置了附件的来信。核对使用脱敏文本，不能还原完整对话或证明实际发过附件。可在样本库筛选「仅保存标注」复核。','muted'));
  const priority=r=>r.actual===r.target?3:r.attachment?0:r.actual?1:2;
  const matches=element('details');
  matches.append(element('summary','查看一致的 '+summary.matched+' 条来信'));
  for(const r of rows.slice().sort((a,b)=>priority(a)-priority(b))){
   const same=r.actual===r.target,el=element('article','',!same&&r.attachment?'learn-regression':'learn-example');
   const meta=element('div','','learn-meta'),body=element('p',r.text,'learn-body');body.dir='auto';
   meta.append(tag(contexts[r.mode]),tag(r.lang||'未知语言'),tag(same?'一致':r.actual?'意向不同':'未判定'));
   if(r.usedContext)meta.append(tag('已参考上文'));
   if(r.attachment)meta.append(tag('可能发送附件'));
   else if(r.state==='handoff')meta.append(tag('转人工'));
   el.append(meta,body,element('small','人工标注 '+role(r.target)+'　·　本地判断 '+role(r.actual),'muted'));
   (same?matches:root).append(el);
  }
  if(summary.matched)root.append(matches);
 }
 function showAdChecks(checks,title='广告菜单模拟验证'){
  if(!checks)return;
  if(!checks.available){
   root.append(element('p','当前规则未生成采购和代理两个选项，已跳过广告菜单验证。','muted'));
   return;
  }
  const detail=element('details'),rows=checks.rows;
  const names={Purchase:'采购',Distributor:'申请代理',Support:'技术支持','Local distributor inquiry':'寻找当地经销商',
   'Technical parameter inquiry':'技术参数咨询',
   language_preference:'切换语言',acknowledgement:'礼貌确认',ad_wait:'等待补充'};
  const display=key=>names[key]||key||'未判定';
  detail.append(element('summary',title+' · '+rows.filter(r=>r.passed).length+' / '+rows.length+' 通过'),
   element('p','使用合成问句和当前规则，单独检查菜单分流与附件。未调用模型，不计入真实来信的验证结果。','muted'));
  for(const r of rows.slice().sort((a,b)=>Number(a.passed)-Number(b.passed))){
   const row=element('article','',r.passed?'learn-example':'learn-regression');
   row.append(tag(r.passed?'通过':'待核对'),element('p',r.text,'learn-body'),
    element('small','预期 '+display(r.expected)+'　·　实际 '+display(r.actual)+(r.lang?' · 语言 '+r.lang+' / '+(r.detected||'未判定'):'')+(r.attachment?'　·　有附件':''),'muted'));
   detail.append(row);
  }
  root.append(detail);
 }
 function renderReplay(data){
  const title=data.heldOut?'独立验证集':'已启用样本交叉核对';
  if(data.heldOut||data.source==='active'){
   root.append(button(data.heldOut?'交叉核对已启用样本':'返回验证集',action(()=>{
    replaySource=data.heldOut?'active':'samples';return load();
   })));
  }
  status.textContent=title+' · 按当前规则及已保存向量，比较启用样本前后。排除同一客户和相同措辞，最多回放最近 100 条。';
  if(data.observed){
   const report=data.observed,summary=element('div','','learn-summary');
   const score=g=>g.total?g.matched+' / '+g.total+'（'+(100*g.matched/g.total).toFixed(1)+'%）':'暂无标注';
   root.append(element('h3','线上原判与人工标注的一致率'));
   for(const [key,title] of [['natural','自由描述'],['menu','直接选菜单'],['paused','人工接管后'],['recent','近 7 天']])summary.append(metric(title,score(report[key])));
   root.append(summary,element('p','合计 '+score(report.all)+'，其中未判定 '+report.all.unresolved+' 条。最近 500 条已复核的线上来信中，缺少判定记录的 '+report.unavailable+' 条未计入。接管后和近 7 天可与前两项重叠。样本由人工挑选，不能代表全部来信。','muted'),element('h3','按当前规则回放'));
  }
  showAdChecks(data.adChecks);
  showAdChecks(data.briefChecks,'多语言业务与售后模拟验证');
  if(!data.rows.length){root.append(element('p','请先把部分来信加入样本库，再将其他客户的来信留作验证。','learn-empty'));return;}
  if(!data.heldOut)root.append(element('p','这里使用已启用的样本逐条检查，结果不计入独立验证集。','muted'));
  if(!data.enabled)root.append(element('p','当前智能意向识别已关闭，两组均使用本地规则。','muted'));
  const total=data.groups[0],ratio=(n,all)=>n+' / '+all+'（'+(n*100/all).toFixed(1)+'%）';
  const summary=element('div','','learn-summary');
  summary.append(metric('未加入人工样本',ratio(total.before,total.total)),metric('加入人工样本后',ratio(total.after,total.total)),metric('改对',total.gained),metric('改错',total.lost));
  root.append(summary,element('p','比值表示与人工标注一致的条数占比，未判定计入总数。单独索取目录按目录统计，仍由采购流程接待。普通菜单优先参考前一条开启菜单的设备或工程背景，广告菜单按送达记录重建。接管后的来信仅核对本地判断。首条来信单独测试。不会发送消息或调用云端。','muted'));
  showCoverage(data.coverage);
  for(const r of data.groups.slice(1)){
   const [type,key]=r.group.split(':');
   root.append(element('p',(type==='lang'?'语言 · '+(key||'未知'):'意向 · '+role(key))+'　'+ratio(r.before,r.total)+' → '+ratio(r.after,r.total),'learn-group'));
  }
  const severity=r=>r.after===r.target?3:r.before===r.target?0:r.after?1:2;
  for(const item of data.rows.slice().sort((a,b)=>severity(a)-severity(b))){
   const el=element('article','',item.before===item.target&&item.after!==item.target?'learn-regression':'learn-example');
   const outcome=item.after===item.target?item.before===item.target?'一致':'改对':item.before===item.target?'改错':item.after?'意向不同':'未判定';
   el.append(tag(outcome),element('p',item.text),element('small',contexts[item.mode]+'　·　标注 '+role(item.target)+'　·　'+role(item.before)+' → '+role(item.after)+'　·　可参考样本 '+item.peers+(item.usedContext?'　·　已参考上文':''),'muted'));root.append(el);
  }
 }
 async function load(){
  const current=snapshot(),ticket=++sequence;
  selected.clear();updateSelection();root.replaceChildren();
  const rows=!!views[view];
  $('learn-filter').hidden=!rows;$('learn-actions').hidden=$('learn-pages').hidden=true;
  if(!admin()||!current.account){status.textContent='请先选择 WhatsApp 账号';return;}
  status.textContent='正在读取…';
  const valid=()=>ticket===sequence&&isCurrent(current)&&admin();
  try{
   if(view==='replay'||view==='labeled'){
    $('learn-metrics').replaceChildren();
    const data=await api('intent-replay',{source:view==='labeled'?'labeled':replaySource}, {},current.account);
    if(valid())(data.source==='labeled'?renderLabeled:renderReplay)(data);
    return;
   }
   const data=await api('intent-learning',undefined,{view:rows?$('learn-view').value:'all',page,lang:rows?$('learn-lang').value:'',keyword:rows?$('learn-search').value.trim():''},current.account);
   if(!valid())return;
   const {counts,summary}=data;
   $('learn-metrics').replaceChildren(metric('待审核建议',counts.pending),metric('已启用样本',counts.active),metric('验证集',counts.checks),metric('模型明确判断 / 任务',(summary.matched||0)+' / '+summary.total));
   if(view==='signals'){status.textContent='按保留日志统计，展示最近 100 次意向判断。';renderSignals(data);return;}
   status.textContent=archivedAccount?'账号已归档，仅可查看。':view==='queue'?'优先复核人工建议、已锁定分类、未匹配及意向冲突的来信。':view==='library'?'启用的样本会参与本账号的语义判断。标注和向量独立于诊断日志保存。':'历史消息仅供复核。选择有明确业务需求的客户来信。';
   if(data.review&&!archivedAccount){
    const r=data.review;
    status.textContent='近 '+r.days+' 天'+(r.capped?'最近 ':'共 ')+r.scanned+' 条可复核来信，筛出 '+r.total+' 条，涉及 '+r.customers+' 位客户。'+
     (r.repeats?'已合并或略过 '+r.repeats+' 条重复来信。':'')+'复核提示不改变客户分类。';
   }
   $('learn-actions').hidden=archivedAccount||!data.items.length;
   $('learn-pages').hidden=page===1&&!data.more;$('learn-page').textContent='第 '+page+' 页';$('learn-prev').disabled=page===1;$('learn-next').disabled=!data.more;renderRows(data.items);
  }catch(error){if(valid())status.textContent=error.message;}
 }
 function open(next='queue'){
  view=next;page=1;replaySource='samples';
  for(const b of $('learn-tabs').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
  if(views[view])options($('learn-view'),views[view],views[view][0][0]);
  options($('learn-lang'),[['','全部语言'],...replyLanguages.filter(([code])=>code)],'');
  $('learn-search').value='';return load();
 }
 async function correct(m){
  const scope=snapshot(),ticket=++editSequence,chat=activePanel()==='inbox';
  const item=admin()?await api('intent-learning',undefined,{id:m.id,phone:m.phone},scope.account):m;
  if(ticket===editSequence&&isCurrent(scope)&&!archivedAccount&&(chat?activePanel()==='inbox'&&selectedCustomer===m.phone:activePanel()==='learning'))edit([item]);
 }
 function modeChanged(){
  const remote=admin()&&['active','validation'].includes($('learn-mode').value);
  $('learn-consent-wrap').hidden=!remote;$('learn-consent').required=remote;$('learn-consent').checked=false;
  $('learn-submit').textContent=admin()?remote?'确认并生成向量':'保存标注':'提交复核';
 }
 function edit(entries){
  if(!entries.length||saving||archivedAccount)return;
  const ticket=++editSequence,scope=snapshot(),isAdmin=admin(),fields=$('learn-fields'),error=$('learn-error');
  const valid=()=>ticket===editSequence&&isCurrent(scope)&&admin()===isAdmin;
  const single=entries.length===1;
  form.reset();fields.replaceChildren();error.textContent='';
  $('learn-title').textContent=single?'纠正意向':'批量标注 · '+entries.length+' 条';
  $('learn-admin').hidden=!isAdmin;$('learn-sync-wrap').hidden=!single;
  $('learn-mode').value=single&&['active','validation'].includes(entries[0].status)?entries[0].status:'labeled';
  $('learn-note').textContent=isAdmin?'保存将替换所选来信的原标注。仅保存标注不会调用模型，也不会参与自动回复。':'提交后由管理员审核，不会更改当前分类或发送消息。';
  const controls=entries.map(m=>{
   const block=element('section','','learn-edit');
   if(m.received)block.append(rowHeader(m));
   if(m.context?.length){const context=element('details');context.append(element('summary','前文 · 仅供复核'),...m.context.map(s=>element('p',s)));block.append(context);}
   const input=element('textarea');input.value=m.text||m.body;input.rows=3;input.dir='auto';input.readOnly=!isAdmin;input.required=true;input.maxLength=1800;
   labeled(block,isAdmin?'脱敏样本文本':'客户来信',input);
   const select=options(element('select'),[['','请选择正确意向'],...Object.entries(labels)],m.label||'');select.required=true;
   labeled(block,'正确意向',select);
   block.append(element('small',['原判断 '+(m.original||'未分类'),m.category?'客户分类 '+m.category:'',m.diagnostic?diagnosis(m.diagnostic):''].filter(Boolean).join(' · '),'muted'));
   input.oninput=()=>{$('learn-consent').checked=false;};fields.append(block);return {m,input,select};
  });
  modeChanged();
  form.onsubmit=async event=>{
   event.preventDefault();if(!valid()||saving)return;
   const items=controls.map(({m,input,select})=>({phone:m.phone,id:m.id,revision:m.revision||'',label:select.value,status:$('learn-mode').value,text:input.value.trim(),consent:$('learn-consent').checked,sync:single&&$('learn-sync').checked}));
   saving=true;form.inert=true;error.textContent='正在保存…';
   try{
    const first=items[0];
    await (isAdmin?api('intent-learning',{items},{},scope.account):api('intent-propose',{id:first.id,phone:first.phone,label:first.label},{},scope.account));
    if(!valid())return;
    dialog.close();
    if(activePanel()==='learning')await load();
    else if(activePanel()==='inbox'&&selectedCustomer===first.phone&&first.sync)await loadInbox();
    if(valid())$('error').textContent=isAdmin?'已保存 '+items.length+' 条标注':'已提交给管理员复核';
   }catch(e){if(valid())error.textContent=e.message;}finally{saving=false;form.inert=false;}
  };
  dialog.showModal();dialog.scrollTop=0;
 }
 dialog.oncancel=e=>{if(saving)e.preventDefault();};
 dialog.onclose=()=>{if(!dialog.open){$('learn-fields').replaceChildren();form.onsubmit=null;}};
 $('learn-mode').onchange=modeChanged;$('learn-cancel').onclick=()=>dialog.close();
 $('learn-selected').onclick=()=>edit([...selected.values()]);
 $('learn-filter').onsubmit=action(()=>{page=1;return load();});
 $('learn-refresh').onclick=action(()=>load());
 $('learn-prev').onclick=action(()=>{page=Math.max(1,page-1);return load();});
 $('learn-next').onclick=action(()=>{page++;return load();});
 for(const b of $('learn-tabs').querySelectorAll('button'))b.onclick=action(()=>open(b.dataset.view));
 return {open,clear,correct,diagnosis};
})();
