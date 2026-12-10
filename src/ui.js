'use strict';
const $=id=>document.getElementById(id);
let setup=false,rules=[];
async function api(path,data){
  const response=await fetch('/api/'+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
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
  el.addEventListener('input',()=>fn(type==='checkbox'?el.checked:el.value));wrap.append(el);container.append(wrap);
}
function render(){
  $('rules').replaceChildren();
  rules.forEach((r,i)=>{
    const node=document.createElement('div');node.className='rule';
    field(node,'意向',r.intent,v=>r.intent=v);
    field(node,'关键词（逗号分隔）',r.keywords.join(', '),v=>r.keywords=v.split(/[,，]/).map(s=>s.trim()).filter(Boolean));
    field(node,'排除词（逗号分隔）',(r.exclusions||[]).join(', '),v=>r.exclusions=v.split(/[,，]/).map(s=>s.trim()).filter(Boolean));
    field(node,'优先级',r.priority,v=>r.priority=Number(v),'number');
    const wrap=document.createElement('label');wrap.textContent='匹配方式';const select=document.createElement('select');
    for(const [v,t] of [['contains','任一关键词'],['all','全部关键词'],['exact','完全匹配']]){const opt=new Option(t,v);select.add(opt);}select.value=r.mode;select.onchange=()=>r.mode=select.value;wrap.append(select);node.append(wrap);
    field(node,'回复内容',r.reply,v=>r.reply=v,'textarea');field(node,'启用',r.enabled,v=>r.enabled=v,'checkbox');
    const del=document.createElement('button');del.textContent='删除';del.onclick=()=>{rules.splice(i,1);render();};node.append(del);$('rules').append(node);
  });
}
async function init(){
  const auth=await api('auth');setup=!auth.configured;
  $('login').hidden=auth.authenticated;$('dashboard').hidden=!auth.authenticated;$('logout').hidden=!auth.authenticated;
  $('auth-title').textContent=setup?'设置访问密码':'登录';$('auth-button').textContent=setup?'设置密码':'登录';
  $('password').autocomplete=setup?'new-password':'current-password';
  $('auth-form').hidden=setup&&!auth.canSetup;
  $('auth-hint').textContent=setup&&!auth.canSetup?'请先在运行 AutoMsg 的电脑上设置密码。':'';
  if(auth.authenticated){const status=await api('status');$('status').textContent='版本 '+status.version+' · '+status.update.state+' · WhatsApp '+(status.whatsapp==='configured'?'已配置':'未接入');
    for(const address of status.addresses){const p=document.createElement('p');const a=document.createElement('a');a.href=address;a.textContent=address;p.append(a);$('status').append(p);}
    rules=(await api('rules')).rules;render();await loadWA();await loadNotification();await loadInbox();}
}
$('auth-form').onsubmit=action(async()=>{const password=$('password').value;if(setup)await api('setup',{password});await api('login',{password});$('password').value='';await init();});
$('logout').onclick=action(async()=>{await api('logout',{});await init();});
$('add').onclick=()=>{rules.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2),intent:'',keywords:[],exclusions:[],priority:0,mode:'contains',reply:'',enabled:true});render();};
$('save').onclick=action(async()=>{await api('rules',{rules});$('error').textContent='已保存';});
$('preview-form').onsubmit=action(async()=>{const r=await api('preview',{message:$('message').value});$('result').textContent=r.match?'意向：'+r.match.intent+'\n回复：'+r.match.reply:'无匹配规则';});
async function loadWA(){const w=await api('whatsapp');$('wa-phone').value=w.phone;$('wa-version').value=w.version;$('wa-enabled').checked=w.enabled;for(const id of ['wa-token','wa-secret','wa-verify'])$(id).value='';}
async function loadInbox(){const data=await api('inbox');$('counts').textContent=data.counts.map(x=>x.state+': '+x.total).join(' · ')||'暂无消息';$('contacts').replaceChildren();$('messages').replaceChildren();
  for(const c of data.contacts){const row=document.createElement('div');row.className='entry';const s=document.createElement('span');s.textContent=c.name+' · '+c.phone+' · '+(c.intent||'未分类');const b=document.createElement('button');b.textContent=c.paused?'恢复自动回复':'人工接管';b.onclick=action(async()=>{await api('pause',{phone:c.phone,paused:!c.paused});await loadInbox();});row.append(s,b);$('contacts').append(row);}
  for(const m of data.messages){const row=document.createElement('div');row.className='entry';const s=document.createElement('span');s.textContent=m.name+' · '+m.body+' → '+(m.reply||'未回复')+' · '+m.state+(m.notification_state?' · 通知 '+m.notification_state:'');row.append(s);$('messages').append(row);}
}
$('wa-form').onsubmit=action(async()=>{await api('whatsapp',{phone:$('wa-phone').value,version:$('wa-version').value,token:$('wa-token').value,secret:$('wa-secret').value,verifyToken:$('wa-verify').value,enabled:$('wa-enabled').checked});await loadWA();$('error').textContent='已保存';});
$('refresh-inbox').onclick=action(loadInbox);
async function loadNotification(){const n=await api('notification');$('notify-url').value='';$('notify-format').value=n.format;$('notify-enabled').checked=n.enabled;$('notify-status').textContent=n.configured?'已配置地址。启用后会将客户姓名、号码和消息发送到该地址。':'尚未配置。';}
$('notification-form').onsubmit=action(async()=>{await api('notification',{url:$('notify-url').value,format:$('notify-format').value,enabled:$('notify-enabled').checked});await loadNotification();$('error').textContent='已保存';});
$('notify-clear').onclick=action(async()=>{await api('notification',{clear:true,enabled:false,format:$('notify-format').value});await loadNotification();});
action(init)();
