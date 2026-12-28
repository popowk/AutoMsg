'use strict';
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {statement,transaction}=require('./sql.cjs');
const DAY=86400000;
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const identity=({id,username,role})=>({id,username,role});
const normalize=value=>typeof value==='string'?value.trim().normalize('NFKC'):'';
function domainOrigin(host){
 if(typeof host!=='string'||host.length>260||!/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?$/i.test(host))return '';
 try{return new URL('https://'+host).origin;}catch{return '';}
}
function createAccess(file,config,save,hashPassword){
 const db=new DatabaseSync(file);
 db.exec(`CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, uid TEXT NOT NULL, version TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS assignments(
  uid TEXT NOT NULL, account TEXT NOT NULL, phone TEXT NOT NULL, active INTEGER NOT NULL, changed INTEGER NOT NULL,
  PRIMARY KEY(uid,account,phone)) WITHOUT ROWID;`);
 // Remember the customer independently of the assignee. User deletion, role
 // changes and revocation must never reopen automatic assignment.
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assigned_customers'").get()){
  transaction(db,()=>db.exec(`CREATE TABLE IF NOT EXISTS assigned_customers(
   account TEXT NOT NULL, phone TEXT NOT NULL, PRIMARY KEY(account,phone)) WITHOUT ROWID;
   INSERT OR IGNORE INTO assigned_customers SELECT account,phone FROM assignments;`));
 }
 db.exec('CREATE INDEX IF NOT EXISTS customer_assignments ON assignments(account,phone,uid) WHERE active=1');
 const sql=query=>statement(db,query);
 // Preserve the installed password, including on installations using the OS vault.
 const users=()=>config().password?[{id:'primary',username:config().adminName||'admin',role:'admin',password:config().password},...(config().users||[])]:[];
 const byId=id=>users().find(u=>u.id===id);
 const byName=name=>users().find(u=>u.username.toLowerCase()===normalize(name).toLowerCase());
 const version=u=>digest(JSON.stringify([identity(u),u.password.hash]));
 const days=()=>config().sessionDays||1;
 function session(token){
  if(!token)return null;
  const s=sql('SELECT * FROM sessions WHERE token=? AND expires>?').get(digest(token),Date.now());
  const u=s&&byId(s.uid);
  return u&&s.version===version(u)?u:null;
 }
 function logout(token){if(token)sql('DELETE FROM sessions WHERE token=?').run(digest(token));}
 function login(user,previous){
  const token=crypto.randomBytes(32).toString('hex'),now=Date.now();
  transaction(db,()=>{
   logout(previous);
   sql('DELETE FROM sessions WHERE expires<=?').run(now);
   sql('DELETE FROM sessions WHERE token IN (SELECT token FROM sessions ORDER BY created DESC LIMIT -1 OFFSET 255)').run();
   sql('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(token),user.id,version(user),now,now+days()*DAY);
  });
  return token;
 }
 const active=()=>!!sql('SELECT 1 FROM sessions WHERE expires>? LIMIT 1').get(Date.now());
 function setDays(n){
  if(!Number.isInteger(n)||n<1||n>30)throw Error('登录有效期应为 1 到 30 天的整数');
  save({...config(),sessionDays:n});
  sql('UPDATE sessions SET expires=min(expires,created+?)').run(n*DAY);
 }
 function revoke(id){sql('DELETE FROM sessions WHERE uid=?').run(id);}
 function describe(user){
  return {...identity(user),revision:sql('SELECT COALESCE(max(changed),0) AS n FROM assignments WHERE uid=?').get(user.id).n};
 }
 const assignments=id=>sql('SELECT account,phone FROM assignments WHERE uid=? AND active=1 ORDER BY account,phone').all(id);
 const phones=(id,account)=>sql('SELECT phone FROM assignments WHERE uid=? AND account=? AND active=1').all(id,account).map(r=>r.phone);
 const grant=(id,account,phone)=>sql('SELECT active,changed FROM assignments WHERE uid=? AND account=? AND phone=?').get(id,account,phone);
 function assign(id,account,phone,enabled,automatic=false){
  if(byId(id)?.role!=='operator'||!account||!phone||typeof enabled!=='boolean')throw Error('请选择普通用户和客户');
  return transaction(db,()=>{
   const first=sql('INSERT OR IGNORE INTO assigned_customers VALUES(?,?)').run(account,phone).changes;
   if(automatic&&!first)return false;
   sql('INSERT OR REPLACE INTO assignments VALUES(?,?,?,?,?)').run(id,account,phone,Number(enabled),Date.now());
   return true;
  });
 }
 const operators=()=>users().filter(u=>u.role==='operator').map(({id,username})=>({id,username}));
 function owners(account,phone){
  const ids=new Set(ownerIds(account,phone));
  return ids.size?operators().filter(u=>ids.has(u.id)).map(u=>u.username):[];
 }
 const ownerIds=(account,phone)=>sql('SELECT uid FROM assignments WHERE account=? AND phone=? AND active=1 ORDER BY uid').all(account,phone).map(r=>r.uid);
 function transfer(account,phone,id,expected,unassign=false){
  if(!Array.isArray(expected)||!expected.every(uid=>typeof uid==='string'))throw Error('请重新打开分配窗口');
  if(unassign){
   if(id!==undefined||!expected.length)throw Error('请选择已分配的客户');
  }else if(byId(id)?.role!=='operator')throw Error('请选择有效的普通用户');
  return transaction(db,()=>{
   const ids=ownerIds(account,phone);
   if(ids.length!==expected.length||ids.some((uid,i)=>uid!==expected[i]))return null;
   if(ids.length===1&&ids[0]===id)return [];
   const changed=Date.now();
   sql('INSERT OR IGNORE INTO assigned_customers VALUES(?,?)').run(account,phone);
   if(unassign){
    // Keep the one-time claim consumed even when no operators remain.
    sql('UPDATE assignments SET active=0,changed=? WHERE active=1 AND account=? AND phone=?').run(changed,account,phone);
    return ids;
   }
   sql('UPDATE assignments SET active=0,changed=? WHERE active=1 AND account=? AND phone=? AND uid<>?').run(changed,account,phone,id);
   sql('INSERT OR REPLACE INTO assignments VALUES(?,?,?,?,?)').run(id,account,phone,1,changed);
   return [...new Set([...ids,id])];
  });
 }
 const list=()=>({days:days(),users:users().map(u=>({...identity(u),customers:assignments(u.id)}))});
 async function changePassword(token,user,password){
  const salt=crypto.randomBytes(32).toString('hex');
  const credential={salt,hash:await hashPassword(password,salt)};
  const live=session(token);
  if(!live||live.id!==user.id||version(live)!==version(user))return false;
  const next=config();
  if(live.id==='primary')save({...next,password:credential});
  else save({...next,users:next.users.map(u=>u.id===live.id?{...u,password:credential}:u)});
  revoke(live.id);
  return true;
 }
 async function edit(actor,input,stillAdmin){
  const {id,role,password,remove}=input,username=normalize(input.username);
  const old=id?byId(id):null;
  if(id&&!old)throw Error('用户不存在');
  if(id===actor.id&&(remove||role!=='admin'))throw Error('不能删除或降级当前管理员');
  if(id==='primary'&&(remove||role!=='admin'))throw Error('初始管理员必须保留');
  if(remove){
   if(!old)throw Error('用户不存在');
   save({...config(),users:config().users.filter(u=>u.id!==id)});
   revoke(id);sql('DELETE FROM assignments WHERE uid=?').run(id);return;
  }
  if(!/^[\p{L}\p{N}_.@-]{1,48}$/u.test(username)||!['operator','admin'].includes(role))throw Error('用户名或角色无效');
  let credential=old?.password;
  if(!old||password!==undefined&&password!==''){
   if(typeof password!=='string'||!password.trim()||password.length>1024)throw Error('请输入密码');
   const salt=crypto.randomBytes(32).toString('hex');
   credential={salt,hash:await hashPassword(password,salt)};
  }
  if(!stillAdmin()||old&&(!byId(id)||version(byId(id))!==version(old)))throw Error('账号已变更，请刷新后重试');
  if(users().some(u=>u.id!==id&&u.username.toLowerCase()===username.toLowerCase()))throw Error('用户名已存在');
  const user={id:old?.id||crypto.randomUUID(),username,role,password:credential};
  if(id==='primary')save({...config(),adminName:username,password:credential});
  else save({...config(),users:[...(config().users||[]).filter(u=>u.id!==id),user]});
  if(old){
   if(version(old)!==version(user))revoke(id);
   if(old.role!==role)sql('DELETE FROM assignments WHERE uid=?').run(id);
  }
 }
 return {list,operators,owners,ownerIds,transfer,edit,changePassword,describe,byName,byId,session,login,logout,active,days,setDays,revoke,assign,phones,
  allowed:(id,account,phone)=>typeof phone==='string'&&!!grant(id,account,phone)?.active,
  clearAccount:account=>transaction(db,()=>{
   sql('DELETE FROM assignments WHERE account=?').run(account);
   sql('DELETE FROM assigned_customers WHERE account=?').run(account);
  }),close:()=>db.close()};
}
module.exports={createAccess,domainOrigin};
