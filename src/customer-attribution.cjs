'use strict';
// Calling-code mapping derived from Google libphonenumber CountryCodeToRegionCodeMap.java.
// Copyright (C) 2010 The Libphonenumber Authors; Apache-2.0.
const regions={"1":["US","AG","AI","AS","BB","BM","BS","CA","DM","DO","GD","GU","JM","KN","KY","LC","MP","MS","PR","SX","TC","TT","VC","VG","VI"],"7":["RU","KZ"],"20":["EG"],"27":["ZA"],"30":["GR"],"31":["NL"],"32":["BE"],"33":["FR"],"34":["ES"],"36":["HU"],"39":["IT","VA"],"40":["RO"],"41":["CH"],"43":["AT"],"44":["GB","GG","IM","JE"],"45":["DK"],"46":["SE"],"47":["NO","SJ"],"48":["PL"],"49":["DE"],"51":["PE"],"52":["MX"],"53":["CU"],"54":["AR"],"55":["BR"],"56":["CL"],"57":["CO"],"58":["VE"],"60":["MY"],"61":["AU","CC","CX"],"62":["ID"],"63":["PH"],"64":["NZ"],"65":["SG"],"66":["TH"],"81":["JP"],"82":["KR"],"84":["VN"],"86":["CN"],"90":["TR"],"91":["IN"],"92":["PK"],"93":["AF"],"94":["LK"],"95":["MM"],"98":["IR"],"211":["SS"],"212":["MA","EH"],"213":["DZ"],"216":["TN"],"218":["LY"],"220":["GM"],"221":["SN"],"222":["MR"],"223":["ML"],"224":["GN"],"225":["CI"],"226":["BF"],"227":["NE"],"228":["TG"],"229":["BJ"],"230":["MU"],"231":["LR"],"232":["SL"],"233":["GH"],"234":["NG"],"235":["TD"],"236":["CF"],"237":["CM"],"238":["CV"],"239":["ST"],"240":["GQ"],"241":["GA"],"242":["CG"],"243":["CD"],"244":["AO"],"245":["GW"],"246":["IO"],"247":["AC"],"248":["SC"],"249":["SD"],"250":["RW"],"251":["ET"],"252":["SO"],"253":["DJ"],"254":["KE"],"255":["TZ"],"256":["UG"],"257":["BI"],"258":["MZ"],"260":["ZM"],"261":["MG"],"262":["RE","YT"],"263":["ZW"],"264":["NA"],"265":["MW"],"266":["LS"],"267":["BW"],"268":["SZ"],"269":["KM"],"290":["SH","TA"],"291":["ER"],"297":["AW"],"298":["FO"],"299":["GL"],"350":["GI"],"351":["PT"],"352":["LU"],"353":["IE"],"354":["IS"],"355":["AL"],"356":["MT"],"357":["CY"],"358":["FI","AX"],"359":["BG"],"370":["LT"],"371":["LV"],"372":["EE"],"373":["MD"],"374":["AM"],"375":["BY"],"376":["AD"],"377":["MC"],"378":["SM"],"380":["UA"],"381":["RS"],"382":["ME"],"383":["XK"],"385":["HR"],"386":["SI"],"387":["BA"],"389":["MK"],"420":["CZ"],"421":["SK"],"423":["LI"],"500":["FK"],"501":["BZ"],"502":["GT"],"503":["SV"],"504":["HN"],"505":["NI"],"506":["CR"],"507":["PA"],"508":["PM"],"509":["HT"],"590":["GP","BL","MF"],"591":["BO"],"592":["GY"],"593":["EC"],"594":["GF"],"595":["PY"],"596":["MQ"],"597":["SR"],"598":["UY"],"599":["CW","BQ"],"670":["TL"],"672":["NF"],"673":["BN"],"674":["NR"],"675":["PG"],"676":["TO"],"677":["SB"],"678":["VU"],"679":["FJ"],"680":["PW"],"681":["WF"],"682":["CK"],"683":["NU"],"685":["WS"],"686":["KI"],"687":["NC"],"688":["TV"],"689":["PF"],"690":["TK"],"691":["FM"],"692":["MH"],"800":["001"],"808":["001"],"850":["KP"],"852":["HK"],"853":["MO"],"855":["KH"],"856":["LA"],"870":["001"],"878":["001"],"880":["BD"],"881":["001"],"882":["001"],"883":["001"],"886":["TW"],"888":["001"],"960":["MV"],"961":["LB"],"962":["JO"],"963":["SY"],"964":["IQ"],"965":["KW"],"966":["SA"],"967":["YE"],"968":["OM"],"970":["PS"],"971":["AE"],"972":["IL"],"973":["BH"],"974":["QA"],"975":["BT"],"976":["MN"],"977":["NP"],"979":["001"],"992":["TJ"],"993":["TM"],"994":["AZ"],"995":["GE"],"996":["KG"],"998":["UZ"]};
const display=new Intl.DisplayNames(['zh-CN'],{type:'region'});
function digits(value){return typeof value==='string'&&/^\+?[1-9]\d{6,14}$/.test(value)?value.replace(/^\+/,''):'';}
function phoneFromJid(value){const m=typeof value==='string'&&value.match(/^([1-9]\d{6,14})(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/);return m?m[1]:'';}
function country(value){
 const phone=digits(value);if(!phone)return {number:'',country:'',callingCode:''};
 let code='';for(let n=1;n<=3;n++)if(regions[phone.slice(0,n)]){code=phone.slice(0,n);break;}
 let list=regions[code]||[];
 // Shared codes do not establish an individual country. NANP, +7 etc. remain ambiguous.
 if(code==='1'){
  const nanp={'242':'BS','246':'BB','264':'AI','268':'AG','284':'VG','340':'VI','345':'KY','441':'BM','473':'GD','649':'TC','658':'JM','664':'MS','670':'MP','671':'GU','684':'AS','721':'SX','758':'LC','767':'DM','784':'VC','787':'PR','809':'DO','829':'DO','849':'DO','868':'TT','869':'KN','876':'JM','939':'PR'};
  const region=nanp[phone.slice(1,4)];if(region)list=[region];
 }
 if(code==='7'&&['6','7'].includes(phone[1]))list=['KZ'];else if(code==='7'&&['9','8','4','3'].includes(phone[1]))list=['RU'];
 const names=list.filter(x=>x!=='001').map(x=>display.of(x));
 return {number:'+'+phone,country:names.length===1?names[0]:names.length?'共享区号（+'+code+'）': '',callingCode:code?'+'+code:''};
}
const clean=(v,n=256)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,n):'';
function referral(value){
 if(!value||typeof value!=='object')return null;
 const type=clean(value.source_type||value.sourceType||value.type,32).toLowerCase(),clickId=clean(value.ctwa_clid||value.ctwaClid||value.clickId,1024);
 const sourceId=clean(value.source_id||value.sourceId,128);
 const opaque=!!value.ctwaPayload;
 if(!['ad','post'].includes(type)&&!clickId&&!opaque)return null;
 return {type:type==='post'?'post':type==='ad'||clickId||opaque?'ad':'unknown',sourceId,headline:clean(value.headline||value.title,300),body:clean(value.body,1000),sourceApp:clean(value.sourceApp||value.source_app,64),clickId};
}
function nativeReferral(content){
 for(const key of ['extendedTextMessage','imageMessage','videoMessage','audioMessage','documentMessage','stickerMessage']){
  const context=content?.[key]?.contextInfo;if(!context)continue;
  const ad=context.externalAdReply||{};
  const result=referral({...ad,ctwaClid:ad.ctwaClid||context.ctwaClid,ctwaPayload:ad.ctwaPayload||context.ctwaPayload});
  if(result)return result;
 }
 return null;
}
function attribution(row){
 const info=country(row.phone_number||row.phone);
 let source=null;try{const x=JSON.parse(row.referral||'null');source=referral(x);}catch{}
 return {...row,...info,source:source?.type||'unknown',ad:source};
}
function ensureAttributionColumns(db){
 for(const [table,column] of [['contacts','phone_number'],['contacts','referral'],['messages','referral']]){
  const columns=db.prepare('PRAGMA table_info('+table+')').all();
  if(columns.length&&!columns.some(c=>c.name===column))db.exec("ALTER TABLE "+table+" ADD COLUMN "+column+" TEXT NOT NULL DEFAULT ''");
 }
}
module.exports={digits,phoneFromJid,country,referral,nativeReferral,attribution,ensureAttributionColumns};
