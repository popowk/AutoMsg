'use strict';
const $=id=>document.getElementById(id);
let setup=false,rules=[],account='',dirty=false,refreshing=false,selectedCustomer='',epoch=0,page=1,profileDirty=false,profilePhone='',mediaItems=[],quickItems=[],events=null,live=false,eventTimer=null,refreshAgain=false,archivedAccount=false;
async function api(path,data,params={}){
  const query=new URLSearchParams(params);if(account)query.set('account',account);
  const response=await fetch('/api/'+path+'?'+query,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const value=await response.json();
  if(!response.ok)throw Error(value.error||'请求失败');
  return value;
}
function action(fn){return async e=>{e?.preventDefault();$('error').textContent='';try{await fn();}catch(err){$('error').textContent=err.message;}};}
function field(container,label,value,fn,type='text'){
  const wrap=document.createElement('label');wrap.textContent=label;
  const el=document.createElement(type==='textarea'?'textarea':'input');
  if(type!=='textarea')el.type=type;
  if(type==='checkbox')el.checked=value;else el.value=value;
  el.addEventListener('input',()=>{dirty=true;fn(type==='checkbox'?el.checked:el.value);});wrap.append(el);container.append(wrap);
}
function render(){
  $('rules').replaceChildren();
  const query=$('rule-search').value.trim().toLowerCase();
  rules.forEach((r,i)=>{if(query&&![r.intent,...r.keywords].some(v=>String(v).toLowerCase().includes(query)))return;
    const panel=document.createElement('details');panel.className='rule-panel';panel.open=true;const summary=document.createElement('summary');summary.textContent=(r.enabled===false?'已停用 · ':'')+(r.intent||'未命名规则');panel.append(summary);const node=document.createElement('div');node.className='rule';
    field(node,'意向',r.intent,v=>r.intent=v);
    field(node,'关键词（逗号分隔）',r.keywords.join(', '),v=>r.keywords=v.split(/[,，]/).map(s=>s.trim()).filter(Boolean));
    field(node,'排除词（逗号分隔）',(r.exclusions||[]).join(', '),v=>r.exclusions=v.split(/[,，]/).map(s=>s.trim()).filter(Boolean));
    field(node,'优先级',r.priority,v=>r.priority=Number(v),'number');
    const wrap=document.createElement('label');wrap.textContent='匹配方式';const select=document.createElement('select');
    for(const [v,t] of [['contains','任一关键词'],['all','全部关键词'],['exact','完全匹配'],['welcome','首次来信（未匹配）'],['fallback','默认回复（未匹配）']]){const opt=new Option(t,v);select.add(opt);}select.value=r.mode;select.onchange=()=>{dirty=true;r.mode=select.value;};wrap.append(select);node.append(wrap);
    field(node,'回复内容（变量：{{name}}、{{phone}}、{{field:字段名}}）',r.reply,v=>r.reply=v,'textarea');
    const timing=document.createElement('label');timing.textContent='触发时间';const timeMode=document.createElement('select');for(const [v,t] of [['any','全天'],['inside','工作时间'],['outside','非工作时间']])timeMode.add(new Option(t,v));
    r.schedule??={mode:'any',zone:'Asia/Shanghai',days:[1,2,3,4,5],start:'09:00',end:'18:00'};timeMode.value=r.schedule.mode;timeMode.onchange=()=>{r.schedule={zone:'Asia/Shanghai',days:[1,2,3,4,5],start:'09:00',end:'18:00',...r.schedule,mode:timeMode.value};dirty=true;render();};timing.append(timeMode);node.append(timing);
    if(r.schedule.mode!=='any'){field(node,'时区（IANA）',r.schedule.zone,v=>r.schedule.zone=v);field(node,'工作日（0=周日，6=周六）',r.schedule.days.join(','),v=>r.schedule.days=v.split(/[,，]/).map(x=>Number(x.trim())));field(node,'工作开始',r.schedule.start,v=>r.schedule.start=v,'time');field(node,'工作结束',r.schedule.end,v=>r.schedule.end=v,'time');}
    const mediaLabel=document.createElement('label');mediaLabel.textContent='首轮回复附件';const mediaSelect=document.createElement('select');fillMedia(mediaSelect,r.mediaId||'');mediaSelect.onchange=()=>{dirty=true;r.mediaId=mediaSelect.value;};mediaLabel.append(mediaSelect);node.append(mediaLabel);field(node,'启用',r.enabled,v=>r.enabled=v,'checkbox');
    const levelWrap=document.createElement('label');levelWrap.textContent='意向等级';const rank=document.createElement('select');
    for(const [v,t] of [['normal','普通'],['medium','中意向'],['high','高意向']])rank.add(new Option(t,v));rank.value=r.level||'normal';rank.onchange=()=>{dirty=true;r.level=rank.value;};levelWrap.append(rank);node.append(levelWrap);
    field(node,'流程完成后转人工',!!r.handoff,v=>r.handoff=v,'checkbox');
    const steps=document.createElement('div');steps.className='wide flow-steps';
    const title=document.createElement('strong');title.textContent='多轮问答';steps.append(title);
    r.steps??=[];
    r.steps.forEach((step,j)=>{
      const block=document.createElement('div');block.className='rule flow-node';
      const heading=document.createElement('strong');heading.textContent='步骤 '+(j+1);heading.draggable=true;heading.ondragstart=e=>{e.dataTransfer.setData('text/plain',i+':'+j);};block.ondragover=e=>e.preventDefault();block.ondrop=e=>{e.preventDefault();const [ri,from]=e.dataTransfer.getData('text/plain').split(':').map(Number);if(ri===i&&Number.isInteger(from)&&from>=0&&from<r.steps.length&&from!==j){r.steps.splice(j,0,r.steps.splice(from,1)[0]);dirty=true;render();}};block.append(heading);
      for(const [label,offset] of [['上移',-1],['下移',1]]){const button=document.createElement('button');button.textContent=label;button.disabled=j+offset<0||j+offset>=r.steps.length;button.onclick=()=>{[r.steps[j],r.steps[j+offset]]=[r.steps[j+offset],r.steps[j]];dirty=true;render();};block.append(button);}
      const attach=document.createElement('label');attach.textContent='步骤附件';const sel=document.createElement('select');fillMedia(sel,step.mediaId||'');sel.onchange=()=>{dirty=true;step.mediaId=sel.value;};attach.append(sel);block.append(attach);
      field(block,'采集字段',step.field,v=>step.field=v);
      field(block,'问题',step.question,v=>step.question=v,'textarea');
      const label=document.createElement('label');label.textContent='回答类型';const kind=document.createElement('select');
      for(const [v,t] of [['text','文本'],['number','正整数'],['choice','选择题']])kind.add(new Option(t,v));
      kind.value=step.type;kind.onchange=()=>{dirty=true;step.type=kind.value;if(step.type!=='choice')step.branches=[];render();};label.append(kind);block.append(label);
      if(step.type==='choice'){
        field(block,'选项（逗号分隔）',(step.choices||[]).join(', '),v=>step.choices=v.split(/[,，]/).map(s=>s.trim()).filter(Boolean));
        step.branches??=[];
        for(const [k,b] of step.branches.entries()){
          field(block,'匹配答案',b.answer,v=>b.answer=v);
          const label=document.createElement('label');label.textContent='跳转到';const target=document.createElement('select');
          target.add(new Option('结束流程','@end'));for(const dest of r.steps.slice(j+1))if(dest.field)target.add(new Option(dest.field,dest.field));
          target.value=b.target;target.onchange=()=>{dirty=true;b.target=target.value;};label.append(target);block.append(label);
          const rm=document.createElement('button');rm.textContent='删除条件';rm.onclick=()=>{dirty=true;step.branches.splice(k,1);render();};block.append(rm);
        }
        const add=document.createElement('button');add.textContent='添加条件跳转';add.onclick=()=>{dirty=true;step.branches.push({answer:'',target:'@end'});render();};block.append(add);
      }
      const remove=document.createElement('button');remove.textContent='删除步骤 '+(j+1);remove.onclick=()=>{dirty=true;r.steps.splice(j,1);render();};block.append(remove);steps.append(block);
    });
    const addStep=document.createElement('button');addStep.textContent='添加问答步骤';addStep.onclick=()=>{dirty=true;r.steps.push({field:'',question:'',type:'text',choices:[]});render();};steps.append(addStep);node.append(steps);
    if(r.steps.length){field(node,'流程结束话术',r.completion||'',v=>r.completion=v,'textarea');const label=document.createElement('label');label.textContent='结束附件';const sel=document.createElement('select');fillMedia(sel,r.completionMediaId||'');sel.onchange=()=>{dirty=true;r.completionMediaId=sel.value;};label.append(sel);node.append(label);}
    const del=document.createElement('button');del.textContent='删除';del.onclick=()=>{dirty=true;rules.splice(i,1);render();};node.append(del);const copy=document.createElement('button');copy.textContent='复制规则';copy.onclick=()=>{const clone=structuredClone(r);clone.id=newId();clone.intent+='（副本）';if(['welcome','fallback'].includes(clone.mode)){clone.mode='contains';clone.keywords=['replace-me'];clone.enabled=false;}rules.splice(i+1,0,clone);dirty=true;render();};node.append(copy);const graph=document.createElement('div');graph.className='flow-map wide';for(const [j,step] of r.steps.entries()){const item=document.createElement('div');item.className='flow-card';item.textContent=(j+1)+'. '+(step.field||'未命名')+(step.branches?.length?' · '+step.branches.map(b=>b.answer+' → '+(b.target==='@end'?'结束':b.target)).join(' / '):'');graph.append(item);}if(r.steps.length)node.append(graph);panel.append(node);$('rules').append(panel);
  });
}
async function init(){
  const auth=await api('auth');setup=!auth.configured;
  $('login').hidden=auth.authenticated;$('dashboard').hidden=!auth.authenticated;$('logout').hidden=!auth.authenticated;
  $('auth-title').textContent=setup?'设置访问密码':'登录';$('auth-button').textContent=setup?'设置密码':'登录';
  $('password').autocomplete=setup?'new-password':'current-password';
  $('auth-form').hidden=setup&&!auth.canSetup;
  $('auth-hint').textContent=setup&&!auth.canSetup?'请先在运行 AutoMsg 的电脑上设置密码。':'';
  if(!auth.authenticated)disconnectEvents();
  if(auth.authenticated){await loadAccounts();const status=await api('status');$('status').textContent='版本 '+status.version+' · '+status.update.state+' · WhatsApp '+(status.whatsapp==='configured'?'已配置':'未接入');
    for(const address of status.addresses){const p=document.createElement('p');const a=document.createElement('a');a.href=address;a.textContent=address;p.append(a);$('status').append(p);}
    await loadAccount();await loadNotification();await loadUpdateSettings();}
}
$('auth-form').onsubmit=action(async()=>{const password=$('password').value;if(setup)await api('setup',{password});await api('login',{password});$('password').value='';await init();});
$('logout').onclick=action(async()=>{if((dirty||profileDirty)&&!confirm('未保存的修改将丢失，继续？'))return;await api('logout',{});account='';dirty=false;await init();});
function newId(){return Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');}
$('rule-search').oninput=render;
$('add-templates').onclick=()=>{if(!confirm('追加采购、代理、售后、目录四种英文接待模板？不会覆盖现有规则。'))return;const definitions=[['Purchase',['buy','purchase','price','quotation'],'high',['Product','Quantity','Country']],['Distributor',['distributor','dealer','reseller'],'high',['Company','Country','Sales channel']],['Support',['support','broken','warranty'],'medium',['Model','Issue']],['Catalog',['catalog','brochure','datasheet'],'medium',['Product']]];for(const [intent,keywords,level,fields] of definitions){if(rules.some(r=>r.intent===intent))continue;rules.push({id:newId(),intent,keywords,level,mode:'contains',priority:10,enabled:true,reply:'Thank you for contacting us.',steps:fields.map(field=>({field,question:field+'?',type:field==='Quantity'?'number':'text',choices:[]})),completion:'Thank you. Our team will follow up.',handoff:true});}dirty=true;$('rule-search').value='';render();};
$('add').onclick=()=>{dirty=true;rules.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2),intent:'',keywords:[],exclusions:[],steps:[],completion:'',level:'normal',handoff:false,priority:0,mode:'contains',reply:'',enabled:true});render();};
$('save').onclick=action(async()=>{await api('rules',{rules});dirty=false;$('error').textContent='已保存';});
$('preview-form').onsubmit=action(async()=>{const r=await api('preview',{message:$('message').value});$('result').textContent=r.match?'意向：'+r.match.intent+'\n回复：'+r.match.reply:'无匹配规则';});
async function loadWA(){const w=await api('whatsapp');archivedAccount=w.archived;$('delete-account').hidden=!account||!w.archived;$('archive-account').hidden=!account;$('archive-account').textContent=w.archived?'恢复账号':'归档账号';$('backup-panel').hidden=!account;$('wa-kind').querySelector('[value="native"]').disabled=!w.nativeAvailable;$('wa-kind').value=w.kind;$('network-mode').value=w.networkMode||'system';await loadProxyList(w.proxyProfile||'');$('network-mode').disabled=!w.networkAvailable;$('network-url').value='';$('network-label').textContent=w.networkProxyLabel?'已保存：'+w.networkProxyLabel+'（留空保留）':'';$('network-result').textContent='';$('wa-kind').disabled=!!account;$('gateway-port').value=w.port;$('gateway-session').value=w.session;$('gateway-auto').checked=w.autoReconnect;for(const id of ['gateway-key','gateway-secret'])$(id).value='';showGatewayFields();$('wa-label').value=w.label||'';$('wa-phone').readOnly=!!account;$('wa-phone').value=w.phone;$('wa-version').value=w.version;$('wa-enabled').checked=w.enabled;$('wa-enabled').disabled=w.archived;await loadBackups();for(const id of ['wa-token','wa-secret','wa-verify'])$(id).value='';}
async function loadStats(){const currentAccount=account,summary=await api('overview');if(currentAccount!==account)return;const overview=$('account-overview');overview.replaceChildren();const total=document.createElement('p');total.textContent='账号 '+summary.accounts.length+' · 扫码在线 '+summary.online+' · 未读 '+summary.unread+' · 异常 '+summary.errors;overview.append(total);for(const a of summary.accounts){const row=document.createElement('p');row.textContent=a.label+' · '+a.state+' · 未读 '+a.unread;overview.append(row);}
 const current=account,data=await api('stats');if(current!==account)return;const box=$('stats');box.replaceChildren();
 const table=document.createElement('table'),head=document.createElement('tr');for(const text of ['周期','客户','消息','自动回复','人工回复','异常']){const th=document.createElement('th');th.textContent=text;head.append(th);}table.append(head);
 for(const [key,label] of Object.entries({all:'总计',today:'今日',week:'本周',lastWeek:'上周',month:'本月',lastMonth:'上月'})){const d=data[key]||{},row=document.createElement('tr');for(const value of [label,d.customers||0,d.messages||0,d.automatic||0,d.manual||0,d.errors||0]){const td=document.createElement('td');td.textContent=value;row.append(td);}table.append(row);}box.append(table);
}
async function loadInbox(){
 if(refreshing){refreshAgain=true;return;}refreshing=true;const current=account,seq=++epoch;
 try{
  const [data,search]=await Promise.all([api('inbox'),api('customers',undefined,{q:$('customer-search').value,stage:$('stage-filter').value,level:$('level-filter').value,unread:$('unread-only').checked?'1':'0',page})]);if(current!==account||seq!==epoch)return;
  $('page-number').textContent=page;$('prev-page').disabled=page<=1;$('next-page').disabled=search.contacts.length<50;
  const unread=await api('unread');if(current!==account||seq!==epoch)return;
  $('counts').textContent='未读 '+unread.messages+' · '+data.counts.map(x=>x.state+': '+x.total).join(' · ')||'暂无消息';$('contacts').replaceChildren();$('messages').replaceChildren();
  for(const c of search.contacts){
   const row=document.createElement('div');row.className='entry';
   const b=document.createElement('button');b.className='contact-button';b.textContent=(c.unread?'● '+c.unread+' · ':'')+c.name+' · '+(c.phone.startsWith('lid:')?'WhatsApp ID '+c.phone.slice(4):c.phone)+' · '+(c.intent||'未分类')+' · '+({normal:'普通',medium:'中意向',high:'高意向'}[c.level]||'普通');b.onclick=action(async()=>{if(profileDirty&&!confirm('放弃未保存的客户资料？'))return;profileDirty=false;selectedCustomer=c.phone;await loadConversation();});
   const p=document.createElement('button');p.textContent=c.opted_out?'已退订':c.paused?'恢复自动回复':'人工接管';p.disabled=!!c.opted_out||archivedAccount;p.onclick=action(async()=>{await api('pause',{phone:c.phone,paused:!c.paused});await loadInbox();});
   row.append(b,p);const tag=document.createElement('small');tag.textContent=JSON.parse(c.tags||'[]').join(' · ')+' · '+({new:'待跟进',following:'跟进中',won:'已成交',closed:'已关闭'}[c.stage]||'待跟进');row.append(tag);const fields=JSON.parse(c.fields||'[]');if(fields.length){const el=document.createElement('small');el.textContent=fields.map(x=>x.field+'：'+x.value).join(' · ');row.append(el);}$('contacts').append(row);
  }
  if(selectedCustomer)await loadConversation();else for(const m of data.messages){const row=document.createElement('div');row.className='entry';row.textContent=m.name+' · '+m.body+' → '+(m.reply||'未回复')+' · '+m.state+(m.notification_state?' · 通知 '+m.notification_state:'');$('messages').append(row);}
 }finally{refreshing=false;if(refreshAgain){refreshAgain=false;scheduleRefresh();}}
}
async function loadConversation(){
 const current=account,phone=selectedCustomer;if(!phone)return;
 const data=await api('conversation',undefined,{phone});if(current!==account||phone!==selectedCustomer)return;
 $('conversation').hidden=false;$('messages').replaceChildren();$('conversation-title').textContent=data.customer.name+' · '+phone;
 if(!profileDirty||profilePhone!==phone){profilePhone=phone;profileDirty=false;$('profile-tags').value=JSON.parse(data.customer.tags||'[]').join(', ');$('profile-owner').value=data.customer.owner||'';$('profile-note').value=data.customer.note||'';$('profile-stage').value=data.customer.stage||'new';}
 const history=$('chat-history'),atBottom=history.scrollHeight-history.scrollTop-history.clientHeight<80,oldTop=history.scrollTop;history.replaceChildren();const items=[];
 for(const m of data.inbound){items.push({time:m.received,text:m.body||(m.attachment?'收到附件':'非文本消息'),kind:'incoming',attachment:m.attachment,id:m.id});if(m.reply)items.push({time:m.received+1,text:m.reply+' · '+m.state,kind:'outgoing'});}
 for(const m of data.outgoing)items.push({time:m.created,text:m.body+' · '+m.state,kind:'outgoing'});
 for(const m of items.sort((a,b)=>a.time-b.time)){const el=document.createElement('div');el.className='bubble '+m.kind;el.textContent=m.text;if(m.attachment){try{const a=JSON.parse(m.attachment),link=document.createElement('a');link.textContent='下载 '+a.name;link.href='/api/attachment?'+new URLSearchParams({account,id:m.id});link.download=a.name;el.append(document.createElement('br'),link);if(a.caption)el.append(document.createElement('br'),document.createTextNode(a.caption));const p=document.createElement('button');p.textContent='预览';p.onclick=action(()=>previewFile(link.href,a.name));el.append(p);}catch{}}history.append(el);}
 if(atBottom)history.scrollTop=history.scrollHeight;else history.scrollTop=oldTop;
 if(document.visibilityState==='visible'&&!document.querySelector('[data-panel="inbox"]').hidden&&current===account&&phone===selectedCustomer){const ids=data.inbound.filter(m=>m.unread).map(m=>m.id);if(ids.length)await api('read',{phone,ids});}
 $('manual-form').hidden=!data.customer.paused||!!data.customer.opted_out||archivedAccount;$('reply-hint').textContent=archivedAccount?'账号已归档':data.customer.opted_out?'客户已退订，需客户主动发送 START 或重新订阅。':data.customer.paused?'客户来信后 24 小时内可人工回复。':'请先人工接管。';
}
let searchTimer;
$('customer-search').oninput=()=>{page=1;clearTimeout(searchTimer);searchTimer=setTimeout(()=>loadInbox().catch(()=>{}),250);};
for(const id of ['stage-filter','level-filter','unread-only'])$(id).onchange=action(async()=>{page=1;await loadInbox();});
$('prev-page').onclick=action(async()=>{page=Math.max(1,page-1);await loadInbox();});
$('next-page').onclick=action(async()=>{page++;await loadInbox();});
for(const id of ['profile-tags','profile-note','profile-stage','profile-owner'])$(id).oninput=()=>profileDirty=true;
$('profile-form').onsubmit=action(async()=>{const phone=selectedCustomer;await api('profile',{phone,tags:$('profile-tags').value.split(/[,，]/).map(x=>x.trim()).filter(Boolean),owner:$('profile-owner').value,note:$('profile-note').value,stage:$('profile-stage').value});profileDirty=false;await loadInbox();$('error').textContent='已保存';});
function downloadJson(name,value){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('export-customers').onclick=action(async()=>downloadJson('automsg-customers.json',await api('export-customers')));
$('export-rules').onclick=()=>downloadJson('automsg-rules.json',{rules});
$('import-rules').onclick=()=>$('rule-file').click();
$('rule-file').onchange=action(async()=>{const file=$('rule-file').files[0];if(!file)return;try{if(file.size>1024*1024)throw Error('规则文件过大');const value=JSON.parse(await file.text());const validated=await api('validate-rules',{rules:value.rules});if(!confirm('替换当前编辑中的规则？保存后才生效。'))return;rules=validated.rules;dirty=true;render();}finally{$('rule-file').value='';}});
async function loadDiagnostics(){const current=account,r=await api('diagnostics');if(current!==account)return;const box=$('diagnostics');box.replaceChildren();for(const row of r.rows){const el=document.createElement('p');el.textContent=new Date(row.time).toLocaleString()+' · '+row.source+' · '+row.state+' · '+row.error;box.append(el);}if(!r.rows.length)box.textContent='暂无异常';}
$('refresh-logs').onclick=action(loadDiagnostics);
$('manual-form').onsubmit=action(async()=>{const text=$('manual-text').value,phone=selectedCustomer,current=account,mediaId=$('manual-media').value;if(!text.trim()&&!mediaId)return;const b=$('manual-form').querySelector('button');b.disabled=true;
 try{const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');const r=await api('reply',{phone,text,id,mediaId});
 if(current!==account||phone!==selectedCustomer)return;if(r.state==='sent'){$('manual-text').value='';$('manual-media').value='';}$('error').textContent=r.state==='sent'?'已发送':'发送状态：'+r.state+'，请勿重复发送。';await loadConversation();}finally{b.disabled=false;}
});
$('check-account').onclick=action(async()=>{const r=await api('account-check',{});$('connection-result').textContent=r.ok?'连接正常 · '+r.name+' '+r.number:'连接状态 · '+(r.state||r.status||'网络异常');});
$('password-form').onsubmit=action(async()=>{await api('password',{current:$('current-password').value,password:$('new-password').value});$('current-password').value='';$('new-password').value='';account='';dirty=false;await init();});
$('wa-form').onsubmit=action(async()=>{const result=await api('whatsapp',{kind:$('wa-kind').value,networkMode:$('network-mode').value,proxyProfile:$('network-profile').value,networkProxy:$('network-url').value,port:Number($('gateway-port').value),session:$('gateway-session').value,key:$('gateway-key').value,gatewaySecret:$('gateway-secret').value,autoReconnect:$('gateway-auto').checked,label:$('wa-label').value,phone:$('wa-phone').value,version:$('wa-version').value,token:$('wa-token').value,secret:$('wa-secret').value,verifyToken:$('wa-verify').value,enabled:$('wa-enabled').checked});account=result.account.phone;await loadAccounts();await loadAccount();$('error').textContent='已保存';});
$('refresh-inbox').onclick=action(loadInbox);
async function loadNotification(){const n=await api('notification');$('notify-url').value='';$('notify-format').value=n.format;$('notify-enabled').checked=n.enabled;$('notify-desktop').checked=n.desktop;$('notify-silent').checked=n.silent;$('notify-status').textContent=n.configured?'已配置地址。启用后会将客户姓名、号码和消息发送到该地址。':'尚未配置。';}
$('notification-form').onsubmit=action(async()=>{await api('notification',{url:$('notify-url').value,format:$('notify-format').value,enabled:$('notify-enabled').checked,desktop:$('notify-desktop').checked,silent:$('notify-silent').checked});await loadNotification();$('error').textContent='已保存';});
$('notify-clear').onclick=action(async()=>{await api('notification',{clear:true,enabled:false,format:$('notify-format').value});await loadNotification();});
function tab(name){if(name==='inbox'&&!$('dashboard').hidden)scheduleRefresh();if(name==='settings'&&!$('dashboard').hidden)loadLogSettings().catch(()=>{});if(name==='media'&&!$('dashboard').hidden)loadMedia().catch(()=>{});if(name==='settings'&&!$('dashboard').hidden)loadDiagnostics().catch(()=>{});if(name==='overview'&&!$('dashboard').hidden)loadStats().catch(()=>{});for(const p of document.querySelectorAll('[data-panel]'))p.hidden=p.dataset.panel!==name;for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===name));}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>tab(b.dataset.tab);
async function loadAccounts(){
  const old=account;account='';
  let list;try{list=(await api('accounts')).accounts;}finally{account=old;}
  const sel=$('account-select');sel.replaceChildren(new Option('新增账号 / 默认规则',''));
  for(const a of list)sel.add(new Option((a.archived?'[归档] ':'')+a.label+' · '+(a.kind==='native'?'内置扫码':a.kind==='gateway'?a.session:a.phone),a.phone));
  if(!list.some(a=>a.phone===account))account=list[0]?.phone||'';
  sel.value=account;
}
async function loadAccount(){disconnectEvents();selectedCustomer='';profileDirty=false;profilePhone='';page=1;epoch++;$('conversation').hidden=true;$('manual-text').value='';$('customer-search').value='';$('contacts').replaceChildren();$('messages').replaceChildren();rules=(await api('rules')).rules;dirty=false;await loadMedia();render();await loadWA();await loadQuick();await loadInbox();await loadStats();connectEvents();}
async function choose(id){if((dirty||profileDirty)&&!confirm('未保存的修改将丢失，继续？')){$('account-select').value=account;return;}account=id;$('account-select').value=id;await loadAccount();if(!id)tab('accounts');}
$('account-select').onchange=action(()=>choose($('account-select').value));
$('new-account').onclick=action(()=>choose(''));
function fillMedia(select,value=''){
 select.replaceChildren(new Option('无附件',''));for(const m of mediaItems)select.add(new Option(m.name,m.id));
 if(value&&!mediaItems.some(m=>m.id===value))select.add(new Option('素材不存在',value));
 select.value=value;
}
async function loadMedia(){
 const current=account,data=await api('media');if(current!==account)return;
 mediaItems=data.items;fillMedia($('manual-media'),$('manual-media').value);
 const list=$('media-list');list.replaceChildren();
 for(const m of mediaItems){const row=document.createElement('div');row.className='entry';const label=document.createElement('span');label.textContent=m.name+' · '+(m.size/1048576).toFixed(2)+' MB';const del=document.createElement('button');del.textContent='删除';del.onclick=action(async()=>{if(!confirm('删除素材 '+m.name+'？'))return;await api('media-delete',{id:m.id});await loadMedia();render();});const preview=document.createElement('button');preview.textContent='预览';preview.onclick=action(()=>previewFile('/api/media-file?'+new URLSearchParams({account,id:m.id}),m.name));row.append(label,preview,del);list.append(row);}
 if(!mediaItems.length)list.textContent='暂无素材';
}
$('media-form').onsubmit=action(async()=>{if(!account)throw Error('请先选择账号');const file=$('media-file').files[0];if(!file)return;if(file.size>16*1048576)throw Error('文件过大');
 const button=$('media-form').querySelector('button');button.disabled=true;const current=account;
 try{const query=new URLSearchParams({account,name:file.name,mime:file.type});const r=await fetch('/api/media-upload?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});const data=await r.json();if(!r.ok)throw Error(data.error||'上传失败');if(current===account){$('media-file').value='';await loadMedia();render();$('error').textContent='已上传';}}finally{button.disabled=false;}
});
async function loadQuick(){
 const current=account,r=await api('quick');if(current!==account)return;quickItems=r.items;const sel=$('quick-select');sel.replaceChildren(new Option('快捷话术',''));for(const x of quickItems)sel.add(new Option(x.title,x.id));
}
$('quick-select').onchange=()=>{const x=quickItems.find(x=>x.id===$('quick-select').value);if(x)$('manual-text').value=x.body;$('quick-select').value='';};
function renderQuick(){const root=$('quick-editor');root.replaceChildren();for(const [i,x] of quickItems.entries()){const row=document.createElement('div');row.className='rule';for(const [key,label] of [['title','名称'],['body','话术']]){const wrap=document.createElement('label');wrap.textContent=label;const input=document.createElement(key==='body'?'textarea':'input');input.value=x[key];input.oninput=()=>x[key]=input.value;wrap.append(input);row.append(wrap);}const del=document.createElement('button');del.textContent='删除';del.onclick=()=>{quickItems.splice(i,1);renderQuick();};row.append(del);root.append(row);}}
$('edit-quick').onclick=action(async()=>{if(!account)throw Error('请先选择账号');await loadQuick();renderQuick();$('quick-dialog').showModal();});
$('quick-add').onclick=()=>{quickItems.push({id:Array.from(crypto.getRandomValues(new Uint8Array(12)),x=>x.toString(16).padStart(2,'0')).join(''),title:'',body:''});renderQuick();};
$('quick-save').onclick=action(async()=>{await api('quick',{items:quickItems});$('quick-dialog').close();await loadQuick();});
$('quick-close').onclick=action(async()=>{$('quick-dialog').close();await loadQuick();});
async function loadLogSettings(){const current=account,r=await api('log-settings');if(current===account)$('log-days').value=String(r.days);}
$('save-log-days').onclick=action(async()=>{await api('log-settings',{days:Number($('log-days').value)});await loadDiagnostics();});
$('clear-logs').onclick=action(async()=>{if(!confirm('清空当前账号异常日志？聊天记录不会删除。'))return;await api('log-clear',{});await loadDiagnostics();});
$('simulate-form').onsubmit=action(async()=>{const messages=$('simulation-input').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);const result=await api('simulate',{rules,messages});const root=$('simulation-result');root.replaceChildren();for(const t of result.turns){const row=document.createElement('div');row.className='entry';row.textContent='客户：'+t.message+'\n回复：'+(t.reply||'无回复')+(t.mediaId?' [附件]':'')+'\n状态：'+t.state+(t.intent?' · '+t.intent:'')+(t.fields?.length?' · '+t.fields.map(f=>f.field+'：'+f.value).join('，'):'');root.append(row);}});
function disconnectEvents(){events?.close();events=null;live=false;clearTimeout(eventTimer);$('live-status').textContent='未连接';}
function scheduleRefresh(){clearTimeout(eventTimer);eventTimer=setTimeout(()=>{if(!$('dashboard').hidden&&!document.querySelector('[data-panel="inbox"]').hidden)loadInbox().catch(()=>{});if(!$('dashboard').hidden&&!document.querySelector('[data-panel="overview"]').hidden)loadStats().catch(()=>{});},200);}
function connectEvents(){
 disconnectEvents();if(!account||$('dashboard').hidden)return;
 const stream=new EventSource('/api/events?'+new URLSearchParams({account}));events=stream;
 stream.addEventListener('ready',()=>{if(events!==stream)return;live=true;$('live-status').textContent='实时连接';scheduleRefresh();});
 stream.addEventListener('change',()=>{if(events===stream)scheduleRefresh();});
 stream.onerror=()=>{if(events!==stream)return;live=false;$('live-status').textContent='重连中 · 定时补偿';};
}
async function loadUpdateProgress(){const r=await api('status');$('update-live').textContent='当前 '+r.version+' · '+r.update.state+(r.update.version?' · '+r.update.version:'');}
async function loadUpdateSettings(){const r=await api('update-settings');$('update-channel').value=r.channel;$('update-proxy').value=r.proxy||'';$('vault-status').textContent=r.secureStorage?'系统加密存储已启用':'系统加密存储未启用';await loadUpdateProgress();}
$('system-diagnostics').onclick=action(async()=>downloadJson('automsg-diagnostics.json',await api('system-diagnostics')));
$('save-update-channel').onclick=action(async()=>{await api('update-settings',{channel:$('update-channel').value,proxy:$('update-proxy').value.trim()});$('error').textContent='已保存';});
$('check-update').onclick=action(async()=>{await api('update-settings',{channel:$('update-channel').value,proxy:$('update-proxy').value.trim()});const r=await api('update-check',{});const box=$('update-result');box.textContent=({available:'发现新版本 '+r.version+'，程序将检查热更新',current:'当前渠道已是最新版',no_release:'当前渠道没有可用安装包',unsupported:'系统不支持',error:'检查失败'}[r.state]||r.state);if(r.url&&r.state==='available'){const a=document.createElement('a');a.href=r.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=' 备用安装包';box.append(a);}});
let previewURL='',qrURL='';
function showGatewayFields(){
 const gateway=$('wa-kind').value==='gateway',native=$('wa-kind').value==='native';$('cloud-fields').hidden=gateway||native;$('gateway-fields').hidden=!gateway;$('native-hint').hidden=!native;$('gateway-controls').hidden=!(gateway||native)||!account;$('gateway-compose').hidden=!gateway;$('network-fields').hidden=gateway;$('network-check').disabled=!account||gateway;showNetworkFields();
 for(const el of $('cloud-fields').querySelectorAll('input'))el.disabled=gateway||native;
 for(const el of $('gateway-fields').querySelectorAll('input'))el.disabled=!gateway;
 $('gateway-qr-image').hidden=true;if(qrURL){URL.revokeObjectURL(qrURL);qrURL='';}
}
function showNetworkFields(){const enabled=$('network-mode').value==='proxy';$('network-profile-label').hidden=!enabled;$('network-url-label').hidden=!enabled||!!$('network-profile').value;$('network-url').disabled=!enabled||!!$('network-profile').value;}
async function loadProxyList(selected=$('network-profile').value){
 const result=await api('proxies'),sel=$('network-profile');sel.replaceChildren(new Option('自定义地址',''));for(const p of result.items)sel.add(new Option(p.label+' · '+p.address,p.id));sel.value=selected;
 const root=$('proxy-list');root.replaceChildren();
 for(const p of result.items){const row=document.createElement('div');row.className='entry';const label=document.createElement('span');label.textContent=p.label+' · '+p.address+' · '+p.accounts+' 个账号';const status=document.createElement('span');const check=document.createElement('button');check.textContent='检测';check.onclick=action(async()=>{const r=await api('proxy-check',{id:p.id});status.textContent=r.ok?[r.ip,r.country,r.latencyMs+' ms'].join(' · '):'连接失败';});const del=document.createElement('button');del.textContent='删除';del.disabled=!!p.accounts;del.onclick=action(async()=>{if(!confirm('删除未绑定代理？'))return;await api('proxy-delete',{id:p.id});await loadProxyList();});row.append(label,check,del,status);root.append(row);}
 showNetworkFields();
}
$('network-profile').onchange=showNetworkFields;
$('proxy-form').onsubmit=action(async()=>{await api('proxy-add',{label:$('proxy-name').value,url:$('proxy-address').value});$('proxy-name').value='';$('proxy-address').value='';await loadProxyList();});
$('network-mode').onchange=showNetworkFields;
$('network-check').onclick=action(async()=>{const current=account;$('network-result').textContent='正在检测已保存的网络配置…';const r=await api('network-check',{});if(current===account)$('network-result').textContent=r.ok?[r.ip,r.country,r.region,r.city,r.isp,Number.isFinite(r.latencyMs)?r.latencyMs+' ms':''].filter(Boolean).join(' · '):'出口检测失败，请检查代理配置或网络';});
$('wa-kind').onchange=showGatewayFields;
for(const btn of document.querySelectorAll('[data-gateway]'))btn.onclick=action(async()=>{const command=btn.dataset.gateway;if(command==='logout'&&!confirm('退出 WhatsApp 扫码会话？'))return;const current=account,r=await api('gateway-action',{command});if(current===account)$('gateway-state').textContent=r.ok?'操作已提交':'操作失败 HTTP '+r.status;});
$('gateway-compose').onclick=action(async()=>{if(!confirm('部署文件包含当前网关 API 密钥，请妥善保管。下载后在该目录运行 docker compose -f compose.json up -d。'))return;downloadJson('compose.json',await api('gateway-compose'));});
async function showGatewayStatus(){if(!account||!['native','gateway'].includes($('wa-kind').value)||$('gateway-controls').hidden||document.querySelector('[data-panel="accounts"]').hidden)return;const current=account,r=await api('gateway-monitor');if(current===account){$('gateway-state').textContent='状态：'+r.state+(r.lastRestart?' · 重连 '+r.lastRestart:'');if(r.state==='WORKING')$('gateway-qr-image').hidden=true;else if(r.state==='SCAN_QR_CODE')await showQR().catch(()=>{});}}
setInterval(()=>{showGatewayStatus().catch(()=>{});},10000);
async function showQR(){const current=account,r=await fetch('/api/gateway-qr?'+new URLSearchParams({account}));if(!r.ok)throw Error('二维码暂不可用，请先创建或启动会话');const b=await r.blob();if(current!==account)return;if(qrURL)URL.revokeObjectURL(qrURL);qrURL=URL.createObjectURL(b);$('gateway-qr-image').src=qrURL;$('gateway-qr-image').hidden=false;}
$('gateway-qr').onclick=action(showQR);
async function previewFile(url,name){
 const current=account,r=await fetch(url);if(!r.ok)throw Error('附件不可用');const b=await r.blob();if(current!==account)return;
 if(previewURL)URL.revokeObjectURL(previewURL);previewURL=URL.createObjectURL(b);const root=$('preview-content');root.replaceChildren();$('preview-title').textContent=name;
 const kind=/^(image\/(?:png|jpeg|webp)|video\/mp4|audio\/(?:ogg|mpeg|mp4|aac|amr))$/.exec(b.type);
 if(kind){const el=document.createElement(b.type.startsWith('image/')?'img':b.type.startsWith('video/')?'video':'audio');el.src=previewURL;if(el.tagName!=='IMG')el.controls=true;root.append(el);}else{const link=document.createElement('a');link.href=previewURL;link.download=name;link.textContent='下载文件（不支持内联预览）';root.append(link);}
 $('preview-dialog').showModal();
}
$('preview-close').onclick=()=>$('preview-dialog').close();$('preview-dialog').onclose=()=>{if(previewURL)URL.revokeObjectURL(previewURL);previewURL='';$('preview-content').replaceChildren();};
async function loadBackups(){
 const current=account,result=await api('backups');if(current!==account)return;
 const root=$('backup-list');root.replaceChildren();
 for(const b of result.items){const row=document.createElement('div');row.className='entry';const text=document.createElement('span');text.textContent=new Date(b.created).toLocaleString()+' · '+(b.size/1048576).toFixed(2)+' MB';const restore=document.createElement('button');restore.textContent='合并恢复';restore.disabled=!archivedAccount;restore.onclick=action(async()=>{if(!confirm('合并缺失历史、资料、素材及规则？当前记录不覆盖，新增规则默认停用。'))return;const r=await api('backup-restore',{id:b.id});await loadAccount();$('error').textContent='恢复 '+r.restored+' 条记录，新增 '+r.addedRules+' 条停用规则';});const del=document.createElement('button');del.textContent='删除备份';del.onclick=action(async()=>{if(!confirm('删除该备份？'))return;await api('backup-delete',{id:b.id});await loadBackups();});row.append(text,restore,del);root.append(row);}
 if(!result.items.length)root.textContent='暂无备份';
}
$('archive-account').onclick=action(async()=>{if((dirty||profileDirty)&&!confirm('未保存的修改将丢失，继续？'))return;const archived=!archivedAccount;if(!confirm(archived?'归档后停止接收与自动回复，保留历史资料。':'恢复账号（自动回复仍关闭）？'))return;await api('archive',{archived});await loadAccounts();await loadAccount();});
$('delete-account').onclick=()=>{$('delete-password').value='';$('delete-confirm').value='';$('delete-result').textContent='';$('delete-account-dialog').showModal();};
$('delete-cancel').onclick=()=>$('delete-account-dialog').close();
$('delete-account-form').onsubmit=async e=>{e.preventDefault();const current=account;try{const r=await api('account-delete',{password:$('delete-password').value,confirmation:$('delete-confirm').value});$('delete-account-dialog').close();$('delete-password').value='';if(current===account){account='';dirty=false;profileDirty=false;await loadAccounts();await loadAccount();}if(r.cleanupPending)$('error').textContent='账号已删除，但本地暂存文件清理失败，请检查应用数据目录';}catch(err){$('delete-result').textContent=err.message;}};
$('portable-export').onclick=action(async()=>{
 const current=account,password=$('portable-password').value;if(password.length<8)throw Error('备份密码至少 8 个字符');
 const r=await fetch('/api/portable-export?'+new URLSearchParams({account:current}),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
 if(!r.ok)throw Error((await r.json()).error||'导出失败');const url=URL.createObjectURL(await r.blob());const a=document.createElement('a');a.href=url;a.download='AutoMsg-'+new Date().toISOString().slice(0,10)+'.amsg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$('portable-password').value='';
});
$('portable-import').onclick=action(async()=>{
 const current=account,file=$('portable-file').files[0],password=new TextEncoder().encode($('portable-password').value);
 if(!archivedAccount||!file||file.size>64*1024*1024||password.length<8||password.length>1024)throw Error('请选择空白归档账号、有效备份文件及密码');
 if(!confirm('确认备份来自同一 WhatsApp 账号？仅导入空白归档账号，所有恢复规则默认停用。'))return;
 const header=new Uint8Array(2);new DataView(header.buffer).setUint16(0,password.length);
 const r=await fetch('/api/portable-import?'+new URLSearchParams({account:current}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:new Blob([header,password,file])});
 const result=await r.json();if(!r.ok)throw Error(result.error||'导入失败');$('portable-password').value='';$('portable-file').value='';if(account===current)await loadAccount();$('error').textContent='导入 '+result.inserted+' 条记录，新增 '+result.addedRules+' 条停用规则';
});
$('create-backup').onclick=action(async()=>{await api('backup',{});await loadBackups();});
$('refresh-backups').onclick=action(loadBackups);
tab('inbox');
action(init)();
setInterval(()=>{if(!live&&!$('dashboard').hidden)scheduleRefresh();},10000);
setInterval(()=>{if(!$('dashboard').hidden&&!document.querySelector('[data-panel="settings"]').hidden)loadUpdateProgress().catch(()=>{});},7000);

