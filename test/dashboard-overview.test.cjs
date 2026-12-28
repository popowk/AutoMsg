'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs');
test('dashboard trend follows Beijing midnight, fills empty days and does not count future messages',()=>{
 let clock=Date.parse('2026-12-16T15:59:59Z');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT,received INTEGER,state TEXT);CREATE INDEX by_received ON messages(received)');
  const wb=createWorkbench(db,{getSettings:()=>null,now:()=>clock});
  const add=db.prepare("INSERT INTO messages(id,phone,received,state) VALUES(?,'12345',?,'sent')");
  for(const [id,time] of [['before','2026-12-09T15:59:59Z'],['start','2026-12-09T16:00:00Z'],['last','2026-12-16T15:59:00Z'],['future','2026-12-16T16:00:00Z']]) add.run(id,Date.parse(time));
  const points=wb.dashboardTrend();
  assert.equal(points[0].date,'2026-12-10');assert.equal(points[6].date,'2026-12-16');
  assert.deepEqual(points.map(p=>p.messages),[1,0,0,0,0,0,1]);
  points[0].messages=999;assert.equal(wb.dashboardTrend()[0].messages,1);
  clock+=1000;
  assert.equal(wb.dashboardTrend()[6].date,'2026-12-17');
  assert.deepEqual(wb.dashboardTrend().map(p=>p.messages),[0,0,0,0,0,1,1]);
 }finally{db.close();}
});
test('dashboard presents accessible trend counts before the detail table',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const block=js.slice(js.indexOf('async function readStats('),js.indexOf('const messageState='));
 assert.ok(block.indexOf('box.append(charts)')<block.indexOf("table.setAttribute('aria-label','周期汇总')"));
 assert.match(block,/今日来信.*今日广告来信客户.*当前未读消息/);
 assert.match(block,/intentPeriod:requestedPeriod/);
 const element=(tag,text='',cls='')=>({tag,text,cls,children:[],style:{},attrs:{},append(...items){this.children.push(...items);},addEventListener(){},setAttribute(key,value){this.attrs[key]=value;}});
 const trend=new Function('element','document',block.slice(block.indexOf('function renderInboundTrend('))+';return renderInboundTrend;')(element,{createElementNS:(_,tag)=>element(tag)});
 const rows=trend([{date:'2026-12-16',messages:2},{date:'2026-12-17',messages:0}]).children[3].children.map(row=>row.children[0]);
 assert.equal(rows[0].attrs['aria-label'],'2026-12-16（北京时间）：2 条来信');
 assert.equal(rows[0].children[1].text,'2');
 assert.equal(rows[1].children[1].text,'0');
});

test('overview has a single shell title and starts with the KPI region',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
 const body=html.slice(html.indexOf('<section data-panel="overview"'),html.indexOf('<section data-panel="media"'));
 assert.match(body,/aria-labelledby="page-title"/);
 assert.doesNotMatch(body,/<h2>|page-heading/);
 assert.match(body,/id="stats-account-label" class="sr-only"/);
});

test('dashboard pending card opens the dedicated pending filter',async()=>{
 const js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const code=js.slice(js.indexOf('function renderPendingCard('),js.indexOf('function renderInboundTrend('));
 const selected={},actions=[];
 const node=(tag,text='')=>({tag,text,children:[],attrs:{},append(...items){this.children.push(...items);},setAttribute(key,value){this.attrs[key]=value;}});
 const render=new Function('element','action','selected','actions',`
  const button=(_,onclick)=>Object.assign(element('button'),{onclick}),$=()=>selected;
  const canLeaveConversation=()=>true,resetConversation=()=>{},setInboxView=()=>{},searchTimer=null;
  const resetCustomerFilters=()=>actions.push('reset'),tab=name=>actions.push(name),loadInbox=()=>actions.push('load');
  ${code};return renderPendingCard;
 `)(node,fn=>fn,selected,actions);
 const card=render(12,{sales:8,technical:3,other:1});await card.onclick();
 assert.deepEqual(card.children.slice(0,2).map(x=>x.text),['待跟进客户','12']);
 assert.deepEqual(card.children[2].children.map(x=>x.text),['销售 8','技术 3','其他 1']);
 assert.match(card.attrs['aria-label'],/销售 8，技术 3，其他 1/);
 assert.equal(selected.checked,true);assert.deepEqual(actions,['reset','inbox','load']);
 assert.match(js,/runtime\.hidden=summary\.accounts\.length<2/);
});

test('intent periods use Beijing calendar days and count each customer once by current category',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs');
 const db=new DatabaseSync(':memory:'),day=86400000;
 let clock=Date.parse('2026-12-17T00:00:01+08:00');
 try{
  db.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT,intent TEXT,updated INTEGER);CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT,received INTEGER,state TEXT);");
  const wb=createWorkbench(db,{getSettings:()=>null,now:()=>clock,media:{}});
  const contact=db.prepare("INSERT INTO contacts(phone,name,intent,updated) VALUES(?,'Fixture',?,1)");
  const message=db.prepare("INSERT INTO messages(id,phone,received,state) VALUES(?,?,?,'sent')");
  for(const [p,kind] of [['1','Purchase'],['2','Distributor'],['3','Support'],['4','OEM'],['5','Purchase']])contact.run(p,kind);
  message.run('a','1',clock-1000);message.run('b','1',clock);
  message.run('c','2',clock-6*day);message.run('d','3',clock-21*day);
  message.run('e','4',clock-35*day);message.run('f','5',clock+1000);
  assert.deepEqual(wb.intentDistribution('today'),{purchase:1,distributor:0,oem:0,support:0});
  assert.deepEqual(wb.intentDistribution('7d'),{purchase:1,distributor:1,oem:0,support:0});
  assert.deepEqual(wb.intentDistribution('30d'),{purchase:1,distributor:1,oem:0,support:1});
  assert.deepEqual(wb.intentDistribution(),{purchase:2,distributor:1,oem:1,support:1});
  clock+=1000;assert.equal(wb.intentDistribution('today').purchase,2);
  db.exec("UPDATE contacts SET intent='Support' WHERE phone='1'");
  assert.deepEqual(wb.intentDistribution('today'),{purchase:1,distributor:0,oem:0,support:1});
  clock+=day;assert.deepEqual(wb.intentDistribution('today'),{purchase:0,distributor:0,oem:0,support:0});
 }finally{db.close();}
});
