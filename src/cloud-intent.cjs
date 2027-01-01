'use strict';
// Optional cloud classifier. It only returns an intent label, never a reply.
// No customer identifiers or conversation history are included in the request.
const {focusText,businessClause}=require('./business-brief.cjs');
const {readBounded,discardBody}=require('./bounded-body.cjs');
const URL='https://api.siliconflow.cn/v1/embeddings',MODEL='BAAI/bge-m3';
const SAMPLES={
 purchase:['I want to order cameras and need a quotation','采购摄像机，想了解价格和数量','Quiero comprar cámaras de vigilancia','Je souhaite acheter des caméras','আমি ক্যামেরা কিনতে চাই','म क्यामेरा किन्न चाहन्छु','Saya mahu membeli kamera','Saya ingin membeli kamera','Tôi muốn mua camera','Quero comprar câmeras','أريد شراء كاميرات',"मुझे सीसीटीवी कैमरे खरीदने हैं, कीमत बताइए","مجھے سی سی ٹی وی کیمرے خریدنے ہیں، قیمت بتائیں"],
 distributor:['I want to become an authorized distributor','想成为品牌代理商','Quiero ser distribuidor autorizado','Je souhaite devenir distributeur','আমি পরিবেশক হতে চাই','म वितरक बन्न चाहन्छु','Saya mahu menjadi pengedar','Saya ingin menjadi distributor','Tôi muốn trở thành đại lý','Quero ser distribuidor','أريد أن أصبح موزعا',"मैं आपके उत्पादों का अधिकृत वितरक बनना चाहता हूँ","میں آپ کی مصنوعات کا مجاز تقسیم کار بننا چاہتا ہوں"],
 catalog:['Please send the product catalog or datasheet PDF','请发产品目录或规格书','Envíeme el catálogo de productos','Envoyez-moi la fiche technique','পণ্যের ক্যাটালগ পাঠান','उत्पादन सूची पठाउनुहोस्','Hantar katalog produk','Kirim katalog produk','Gửi danh mục sản phẩm','Envie o catálogo de produtos','أرسل كتالوج المنتجات',"कृपया अपना उत्पाद कैटलॉग भेजें","براہ کرم مصنوعات کی فہرست بھیجیں"],
 technical:['Does the camera support ONVIF and what is the night vision range?','这款摄像机的分辨率、夜视距离是多少？','¿Cuál es la resolución y el alcance nocturno?','Quelle est la résolution de la caméra ?','নাইট ভিশনের দূরত্ব কত?','क्यामेराको रिजोलुसन कति छ?','Berapakah jarak penglihatan malam?','Berapa resolusi kamera?','Độ phân giải camera bao nhiêu?','Qual é a resolução da câmera?','ما هي دقة الكاميرا؟',"इस कैमरे की नाइट विज़न दूरी कितनी है?","اس کیمرے کی نائٹ ویژن کی حد کتنی ہے؟"],
 human:['I need help with a broken camera, payment, delivery, a local dealer or other request','售后维修、付款、运费或找当地代理商','Necesito ayuda con la instalación, el pago o un distribuidor local','Je cherche un revendeur local ou une assistance après-vente','স্থানীয় ডিলার বা মেরামতের সাহায্য চাই','स्थानीय वितरक वा मर्मत सहायता चाहिन्छ','Perlu bantuan penghantaran atau pembaikan','Butuh bantuan pembayaran atau perbaikan','Cần hỗ trợ bảo hành hoặc giao hàng','Preciso de assistência ou entrega','أحتاج مساعدة في الشحن أو الصيانة',"मेरा कैमरा खराब है, मरम्मत में मदद चाहिए","میرا کیمرا خراب ہے، مرمت میں مدد چاہیے"],
 oem:["Can you manufacture CCTV products under our own brand and packaging?","我们想定制自己的品牌标识和包装","¿Pueden fabricar cámaras con nuestra propia marca?","Pouvez-vous fabriquer des caméras sous notre propre marque ?","আমাদের নিজস্ব ব্র্যান্ডে ক্যামেরা তৈরি করা যাবে কি?","हाम्रो आफ्नै ब्रान्डमा क्यामेरा बनाउन मिल्छ?","Boleh buat kamera dengan jenama kami sendiri?","Bisakah memproduksi kamera dengan merek kami sendiri?","Có thể sản xuất camera mang thương hiệu riêng của chúng tôi không?","Podem fabricar câmeras com nossa própria marca?","هل يمكن تصنيع كاميرات بعلامتنا التجارية الخاصة؟","क्या आप हमारे ब्रांड के नाम से कैमरे बना सकते हैं?","کیا آپ ہمارے اپنے برانڈ کے نام سے کیمرے بنا سکتے ہیں؟"]
};
SAMPLES.support=['I forgot the administrator password for my recorder','忘记录像机密码，需要找回','Olvidé la contraseña del grabador','Mon enregistreur redémarre et ne sauvegarde plus les vidéos','আমি রেকর্ডারের পাসওয়ার্ড ভুলে গেছি','मैले रेकर्डरको पासवर्ड बिर्सें','Saya terlupa kata laluan perakam','Perekam saya terus restart dan rekaman tidak tersimpan','Tôi quên mật khẩu đầu ghi','Meu gravador reinicia e não salva as gravações','نسيت كلمة مرور جهاز التسجيل','मैं रिकॉर्डर का पासवर्ड भूल गया','میں ریکارڈر کا پاس ورڈ بھول گیا'];
// Paired examples distinguish pre-sale requirements from faults. Keep
// every class balanced since each class is scored by its nearest sample.
const examples={
 purchase:['请推荐符合项目要求的摄像机，提供报价、样品价格、交期、质保和售后服务条款。','Please quote cameras with configurable admin passwords and FTP upload. Include warranty, technical support terms and lead time.'],
 support:['之前买的设备无法登录，忘记管理员密码了，请帮我恢复。','My installed cameras stopped working. I need technical support and a warranty repair.'],
 technical:['摄像机是否支持网页设置密码、定时抓拍和上传图片？','Can I configure scheduled snapshots and motion detection on the camera?'],
 distributor:['我们是当地安防经销商，想申请成为你们的代理，请提供合作政策。','I would like to distribute your products. What are your dealer requirements and pricing?'],
 oem:['想用我们的品牌和包装批量生产摄像机，请报贴牌费用。','Please quote OEM manufacturing with our logo, branded firmware and custom packaging.'],
 catalog:['请发一份完整的产品目录和规格书供选型。','Please send the latest product catalogue with model specifications.'],
 human:['请帮忙联系销售人员核实订单付款和发货进度。','Please put me in touch with a person about billing and delivery of my order.']
};
for(const [label,samples] of Object.entries(examples))SAMPLES[label].push(...samples);
const classes=['purchase','distributor','catalog','technical','human','oem','support'];
for(const row of require('./intent-contrasts.cjs'))row.forEach((s,i)=>SAMPLES[classes[i]].push(s));
const entries=Object.entries(SAMPLES).flatMap(([intent,samples])=>samples.map(text=>({intent,text})));
function validateIntent(input,previous={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('意向识别配置无效');
 if(input.clear===true)return {enabled:false,key:''};
 const key=input.clearKey===true?'':String(input.key||previous.key||'').trim();
 if(key.length>8192||/[\r\n]/.test(key))throw Error('模型或密钥无效');
 const budget=input.dailyRequests??previous.dailyRequests;
 if(budget!==undefined&&(!Number.isSafeInteger(budget)||budget<1||budget>100000))throw Error('每日调用预算无效');
 const enabled=input.enabled===true;if(enabled&&!key)throw Error('启用前请填写识别接口及模型');
 return {enabled,key,...(budget!==undefined?{dailyRequests:budget}:{}),...(input.priority!==undefined||previous.priority!==undefined?{priority:(input.priority??previous.priority)==='local'?'local':'ai'}:{})};
}
function publicIntent(s){return {enabled:s?.enabled===true,hasKey:!!s?.key,model:MODEL,...(s?.dailyRequests!==undefined?{dailyRequests:s.dailyRequests}:{}),...(s?.priority?{priority:s.priority}:{})};}
function redact(text){
 const clean=String(text??'').normalize('NFKC').trim().slice(0,32000)
 .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[email]')
 .replace(/https?:\/\/[^\s]+/gi,'[url]')
 .replace(/(?:\+|00)?\p{Nd}(?:[\s().-]*\p{Nd}){6,}/gu,'[number]')
 .replace(/((?:管理员密码|密码|密钥|序列号|账号|\b(?:password|passcode|api key|serial number))\s*[:=]\s*)[^\s,，;；。]+/gi,'$1[redacted]')
 .replace(/(?:^|\n)(\s*(?:serial(?: number)?|cloudsee id|username|error code|password|passcode|api key)\s*[:：])\s*[^\n]+/gi,'$1 [redacted]');
 return focusText(clean);
}
function vector(v){
 if(!Array.isArray(v)||v.length!==1024||v.some(n=>typeof n!=='number'||!Number.isFinite(n)))throw Error('意向向量格式无效');
 const norm=Math.hypot(...v);if(!Number.isFinite(norm)||!norm)throw Error('意向向量格式无效');
 return Float32Array.from(v,n=>n/norm);
}
const MIN_SCORE=.76,MIN_MARGIN=.10,LEARNED_MIN=.84;
const round=n=>Number(n.toFixed(4));
function cosine(a,b){
 let n=0;for(let i=0;i<a.length;i++)n+=a[i]*b[i];
 return Math.max(-1,Math.min(1,n));
}
function publicScores(query,reference){
 const scores={};
 for(const [i,{intent}] of entries.entries())scores[intent]=Math.max(scores[intent]??-1,cosine(query,reference[i]));
 return scores;
}
// Scores are similarities, never probabilities. A reviewed example may compete
// with a public example, but it cannot lower the required lead over a rival.
function assess(query,base,samples=[]){
 const scores=new Map(Object.entries(base).map(([intent,score])=>[intent,{intent,score,source:'public'}]));
 const rivalScores=new Map();
 for(const {label,embedding} of samples){
  const score=cosine(query,embedding);
  // Even a near miss can be evidence against a competing class. Do not
  // demote an otherwise valid public match of the same class.
  rivalScores.set(label,Math.max(rivalScores.get(label)??-1,score));
  const current=scores.get(label);
  if(score>(current?.score??-1)&&(score>=LEARNED_MIN||!current||current.score<MIN_SCORE))scores.set(label,{intent:label,score,source:'sample'});
 }
 const [best,...others]=[...scores.values()].sort((a,b)=>b.score-a.score);
 // A sub-threshold sample cannot promote its class, but it can make
 // another class too close to call even if its public score was eligible.
 const [second]=others.map(r=>({...r,score:Math.max(r.score,rivalScores.get(r.intent)??-1)})).sort((a,b)=>b.score-a.score);
 const margin=best.score-second.score;
 const reason=best.score<(best.source==='sample'?LEARNED_MIN:MIN_SCORE)?'low_score':margin<MIN_MARGIN?'close_scores':'matched';
 const diagnostic={reason,source:best.source,first:best.intent,score:round(best.score),second:second.intent,runner:round(second.score),margin:round(margin)};
 return {diagnostic,result:reason==='matched'?{intent:best.intent,score:best.score,margin}:null};
}
function rank(query,reference){return assess(query,publicScores(query,reference)).result;}
async function embed(key,input,fetchImpl,recordUsage=()=>{},deadline=Date.now()+8000){
 const remaining=deadline-Date.now();if(remaining<=0){const e=Error('意向识别超时');e.transient=true;throw e;}
 recordUsage({requests:1,characters:input.reduce((n,t)=>n+Array.from(t).length,0)});
 let response;try{response=await fetchImpl(URL,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({model:MODEL,input,encoding_format:'float'}),redirect:'error',signal:AbortSignal.timeout(Math.min(8000,remaining))});}catch{const e=Error('意向识别服务暂不可用');e.transient=true;throw e;}
 if(!response.ok||!response.body){const e=Error('意向识别服务请求失败');e.status=response.status;const raw=String(response.headers?.get('retry-after')||'').trim(),delay=/^\d+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now();if(Number.isFinite(delay)&&delay>0)e.retryAfterMs=Math.min(600000,delay);await discardBody(response);throw e;}
 const data=JSON.parse((await readBounded(response.body,2*1024*1024,'意向识别响应过大')).toString('utf8')).data;
 if(!Array.isArray(data)||data.length!==input.length)throw Error('意向向量格式无效');
 const result=new Array(input.length);
 for(const item of data){if(!Number.isInteger(item.index)||item.index<0||item.index>=input.length||result[item.index])throw Error('意向向量格式无效');result[item.index]=vector(item.embedding);}
 if(result.filter(Boolean).length!==input.length)throw Error('意向向量格式无效');
 return result;
}
// This module's shared cache contains public references only.
let cached=null,loading=null;
async function references(key,fetchImpl,recordUsage,deadline){
 if(cached&&cached.fetchImpl===fetchImpl)return cached.vectors;
 if(loading&&loading.fetchImpl===fetchImpl&&loading.key===key)return loading.promise;
 const request={fetchImpl,key,promise:null};request.promise=(async()=>{const vectors=[];for(let i=0;i<entries.length;i+=16)vectors.push(...await embed(key,entries.slice(i,i+16).map(x=>x.text),fetchImpl,recordUsage,deadline));cached={fetchImpl,vectors};return vectors;})().finally(()=>{if(loading===request)loading=null;});loading=request;return request.promise;
}
let active=0;
// A lengthy specification can drown out the request. Embed an optional
// excerpt in the same batch, using only clauses from the redacted input.
function reviewInputs(clean){
 const clauses=clean.split(/[\n。！？；;!?]+|\.\s+/u).map(x=>x.trim()).filter(Boolean);
 const requests=clauses.filter(x=>businessClause(x)||/请|希望|想要|询价|求助|能否|需要|\b(?:please|quote|rfq|need|want|could you|can you|would like|help)\b/iu.test(x));
 if(!requests.length||requests.length===clauses.length)return [clean];
 const excerpt=requests.join('\n');
 return excerpt.length>=10&&excerpt.length<=600?[clean,excerpt]:[clean];
}
function failureReason(e){
 if(e?.budget)return 'budget';
 if(e?.cooldown)return 'cooldown';
 if(e?.status===429)return 'rate_limit';
 if([401,403].includes(e?.status))return 'credentials';
 if(e?.status===402)return 'quota';
 if(e?.transient||e?.name==='TimeoutError')return 'network';
 return e?.status?'provider':'invalid_response';
}
function evaluate(inputs,samples){
 const [full,excerpt]=inputs.map(({query,base})=>assess(query,base,samples));
 if(full.result&&excerpt?.result&&full.result.intent!==excerpt.result.intent){
  return {result:null,diagnostic:{...full.diagnostic,reason:'disagreement',excerpt:excerpt.diagnostic.first}};
 }
 const winner=!full.result&&excerpt?.result?excerpt:full;
 return {result:winner.result,diagnostic:{...winner.diagnostic,...(excerpt?{excerpt:excerpt.diagnostic.first,usedExcerpt:winner===excerpt}:{})}};
}
// Reference cache is public and shared. Customer vectors are returned only to
// the calling account, and are persisted only by explicit administrator review.
async function measure(settings,texts,fetchImpl,{allowed=()=>true,cloudGuard}={}){
 const deadline=Date.now()+12000;
 const usage=delta=>cloudGuard?.reserveRequests?cloudGuard.reserveRequests('intent',settings,delta):cloudGuard?.recordUsage('intent',delta);
 const task=async()=>{
  const ref=await references(settings.key,fetchImpl,usage,deadline);
  if(!allowed())return null;
  const queries=await embed(settings.key,texts,fetchImpl,usage,deadline);
  return allowed()?queries.map(query=>({query,base:publicScores(query,ref)})):null;
 };
 return cloudGuard?cloudGuard.run('intent',settings,task):task();
}
async function prepareExamples(settings,texts,fetchImpl=globalThis.fetch,options={}){
 if(!settings?.enabled||!settings.key)throw Error('请先启用智能意向识别，也可以只保存标注');
 if(!Array.isArray(texts)||!texts.length||texts.length>12)throw Error('每批可处理 1 至 12 条');
 if(options.allowed&&!options.allowed())throw Error('账号状态已变更');
 let values;
 try{values=await measure(settings,texts.map(redact),fetchImpl,options);}
 catch(e){throw Error('样本向量生成失败（'+failureReason(e)+'），本批未保存');}
 if(!values)throw Error('账号或识别设置已变更，请重新复核');
 return values;
}
async function classifyDetailed(settings,text,fetchImpl=globalThis.fetch,{allowed=()=>true,cloudGuard,mixed=false,samples=()=>[]}={}){
 const skip=reason=>({result:null,diagnostic:{reason}});
 if(!settings?.enabled||!settings.key)return skip('disabled');
 if(active>=3)return skip('busy');
 if(!allowed())return skip('cancelled');
 const clean=redact(text);if(clean.length<3||!/\p{L}/u.test(clean))return skip('empty');
 active++;try{
  const inputs=await measure(settings,mixed?reviewInputs(clean):[clean],fetchImpl,{allowed,cloudGuard});
  if(!inputs||!allowed())return skip('cancelled');
  return evaluate(inputs,samples());
 }catch(e){return skip(failureReason(e));}finally{active--;}
}
async function classify(...args){return (await classifyDetailed(...args)).result;}
async function testIntent(settings,fetchImpl=globalThis.fetch,{cloudGuard}={}){
 const s=validateIntent({...settings,enabled:true}),start=Date.now();
 const task=()=>embed(s.key,['Public test: product catalog'],fetchImpl,delta=>cloudGuard?.reserveRequests?cloudGuard.reserveRequests('intent',s,delta):cloudGuard?.recordUsage('intent',delta));
 await (cloudGuard?cloudGuard.run('intent',s,task,{probe:true}):task());return {ok:true,elapsedMs:Date.now()-start};
}
module.exports={validateIntent,publicIntent,redact,classify,testIntent,rank,vector,SAMPLES,classifyDetailed,prepareExamples,assess,evaluate,cosine,MIN_SCORE,MIN_MARGIN,LEARNED_MIN};
