'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
test('dashboard redesign preserves unique controls and navigation targets',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length);
 for(const m of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1]),'Missing control '+m[1]);
 const tabs=[...html.matchAll(/data-tab="([^"]+)"/g)].map(m=>m[1]).sort();
 const panels=[...html.matchAll(/data-panel="([^"]+)"/g)].map(m=>m[1]).sort();
 assert.deepEqual(tabs,panels);
 assert.deepEqual(tabs,['accounts','inbox','learning','media','overview','rules','settings','users']);
 assert.match(css,/prefers-color-scheme:dark/);
 assert.match(css,/prefers-reduced-motion:reduce/);
 assert.match(css,/max-width:760px/);
 assert.match(html,/id="theme-mode"/);
});

test('intent rules use selected editor and local draft simulation',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 assert.match(html,/class="rules-workspace"/);
 assert.match(html,/id="rule-list"/);
 assert.match(html,/id="rule-save-state"/);
 assert.match(js,/let selectedRuleId=/);
 assert.match(js,/const i=rules.findIndex\(r=>r.id===selectedRuleId\)/);
 assert.match(js,/api\('simulate',\{rules,messages,advertisement,phone,compareAI/);
 assert.match(html,/接待模拟器/);
 assert.doesNotMatch(html,/id="(?:preview-form|lan-form|wa-kind|update-channel|password-form|gateway-compose)"|WAHA|Cloud API/);
 assert.match(css,/\.rules-workspace\{display:grid/);
 assert.match(css,/max-width:900px/);
});

test('all-page simplification retains reachable actions and responsive layout',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['conversation-takeover','media-search','media-count','gateway-controls','check-account','proxy-panel','backup-panel','apply-update','backup-center','rule-list','save','login'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/api\('rule-delete',\{id:r.id,version:rulesVersion\}/);
 assert.match(js,/function renderMediaList\(\)/);
 assert.match(js,/takeover.onclick=action/);
 assert.match(css,/\.account-workspace\{display:grid/);
 assert.match(css,/\.contact-button\{position:relative/);
 assert.match(css,/max-width:1120px/);
});

test('account selector lives in header, creation lives only in account management',()=>{
 const html=read('index.html'),js=read('ui.js');
 assert.match(html,/<header[^>]*>[\s\S]*?id="account-select"[\s\S]*?<\/header>/);
 assert.match(html,/<section data-panel="accounts"[^>]*>[\s\S]*?id="new-account"/);
 assert.doesNotMatch(html,/<div class="accountbar">/);
 assert.doesNotMatch(js,/新增账号 \/ 默认规则/);
});

test('compact workspace keeps mobile conversation navigation and account controls reachable',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['inbox-workspace','conversation-back','contacts-empty','managed-accounts','account-editor-title','reply-tools','recent-heading'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(html,/<textarea id="manual-text"/);
 assert.match(js,/function canLeaveConversation\(\)/);
 assert.match(js,/function resetConversation\(\)/);
 assert.match(js,/function markRulesDirty\(\)/);
 assert.match(js,/function renderAccountChoices\(\)/);
 assert.match(css,/#inbox-workspace:not\(\.has-conversation\) \.chat-pane\{display:none\}/);
 assert.match(css,/#inbox-workspace\.has-conversation \.customer-pane\{display:none\}/);
});

test('workflow steps can collapse and draft protection covers account changes and hot updates',()=>{
 const js=read('ui.js'),css=read('ui.css');
 assert.match(js,/block\.dataset\.collapsed=String\(expandedStep!==step\)/);
 assert.match(js,/expandedStep=step/);
 assert.match(css,/\.flow-node\[data-collapsed=true\]>:not\(\.step-heading\)\{display:none\}/);
 assert.match(js,/function hasUnsavedWork\(\)/);
 assert.match(js,/r\.state==='sent'&&\$\('manual-text'\)\.value===text&&\$\('manual-media'\)\.value===mediaId/);
 assert.match(js,/if\(ruleWritePending\|\|ruleConflict\)return/);
 assert.match(js,/if\(hasUnsavedWork\(\)&&!updateApplying/);
});

test('configuration workspaces mark unsaved settings and guard refresh and duplicate saves',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['account-save-state','notify-save-state','update-save-state'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/const configDrafts=new Set\(\)/);
 assert.match(js,/function hasAccountUnsavedWork\(\)/);
 assert.match(js,/if\(configDrafts.has\('update'\)\)return/);
 assert.match(js,/if\(form.inert\)return/);
 assert.match(js,/function connectionState\(s\)/);
 assert.match(css,/\.form-state\.is-dirty/);
});

test('account switches protect local form edits and disable stale workspaces after failed loads',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['account-load-error','retry-account-load','stats-account-label','media-kind-filter'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/!accountLoadFailed&&hasAccountUnsavedWork\(\)&&!confirm/);
 assert.match(js,/\$\('dashboard'\)\.inert=accountLoadFailed/);
 assert.match(js,/function hasAccountUnsavedWork\(\)\{return dirty\|\|presentationDirty\(\)\|\|hasReplyDraft\(\)\|\|logDirty\|\|configDrafts\.has\('account'\);\}/);
 assert.match(js,/function canLeaveConversation\(\)\{return !hasReplyDraft\(\)\|\|confirm\('放弃未保存的回复草稿？'\);\}/);
 assert.ok(!js.includes('profileDirty'));
 assert.match(js,/if\(await choose\(a.phone\)\)\{tab\('inbox'\)/);
 assert.match(css,/\.account-load-error:not\(\[hidden\]\)\+#dashboard\{display:none\}/);
});

test('conversation omits customer profile panel and explains suppressed replies while retaining intent evidence',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['profile-panel','profile-form','profile-note','profile-save-state','collected-fields']){assert.ok(!html.includes('id="'+id+'"'),id);assert.ok(!js.includes("'"+id+"'"),id);}
 assert.ok(!js.includes('profileDirty'));assert.ok(js.includes('hasReplyDraft()'));
 assert.ok(js.includes('conversationDecision(m.decision_trace,m.state)'));
 assert.match(js,/paused:'人工接管 · 未自动回复'/);assert.match(js,/showConfirmedAutoReply/);
 assert.match(css,/\.decision-trace\{/);
});

test('compact shared page spacing retains safety notices and usable controls',()=>{
 const html=read('index.html'),css=read('ui.css');
 assert.match(css,/--panel-gap:12px;--panel-pad:14px/);
 assert.match(css,/\.settings-card,\.account-card,\.period-summary\{padding:var\(--panel-pad\)\}/);
 assert.ok(css.includes('#reply-hint:empty'));
 assert.ok(html.includes('代理失效时不切换直连'));
 assert.ok(html.includes('语音发送至指定识别服务'));
 assert.ok(html.includes('不发送真实消息'));
 assert.ok(html.includes('确认永久删除以上本地数据'));
});

test('basic rule configuration precedes optional advanced controls',()=>{
 const js=read('ui.js');
 assert.match(js,/ruleGroup\(editor,'识别客户需求'\)/);
 assert.match(js,/ruleGroup\(advanced,'规则细节'\)/);
 assert.match(js,/editor\.append\(advanced\);panel\.append\(editor\)/);
 assert.match(js,/advanced\.open=advancedRuleOpen/);
});
test('step edits preserve conditional targets and invalidate reordered translated choices',()=>{
 const js=read('ui.js'),start=js.indexOf('function canMoveStep('),end=js.indexOf('let advancedRuleId=',start);
 assert.ok(start>=0&&end>start);
 const {canMoveStep,renameStep,removeStep,updateStepChoices}=new Function(js.slice(start,end)+';return {canMoveStep,renameStep,removeStep,updateStepChoices};')();
 const a={field:'Type',choices:['A','B'],branches:[{answer:'A',target:'Country'},{answer:'B',target:'@end'}]},b={field:'Country'},c={field:'Company'};
 const rule={steps:[a,b,c],locales:{zh:{steps:[{field:'Type',question:'类型？',choices:['甲','乙']},{field:'Country',question:'国家？'}]}}};
 assert.equal(canMoveStep(rule.steps,1,0),false);
 assert.equal(canMoveStep(rule.steps,2,1),true);
 assert.equal(renameStep(rule,b,'Company'),false);
 assert.equal(renameStep(rule,b,'Region'),true);
 assert.equal(a.branches[0].target,'Region');
 assert.equal(rule.locales.zh.steps[1].field,'Region');
 assert.equal(updateStepChoices(rule,a,['B','A']),true);
 assert.equal(rule.locales.zh.steps[0].choices,undefined);
 assert.equal(rule.locales.zh.steps[0].question,'类型？');
 assert.equal(a.branches.length,2);
 assert.equal(updateStepChoices(rule,a,['B','C']),true);
 assert.deepEqual(a.branches,[{answer:'B',target:'@end'}]);
 a.branches.push({answer:'C',target:'Region'});
 assert.equal(removeStep(rule,b),true);
 assert.deepEqual(a.branches,[{answer:'B',target:'@end'}]);
 assert.equal(rule.locales.zh.steps.length,1);
});

test('message recognition has one save form with independent test and clear controls',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 assert.match(html,/<form id="recognition-form">[\s\S]*?id="speech-form"[\s\S]*?id="vision-form"[\s\S]*?id="recognition-save"[\s\S]*?<\/form>/);
 assert.doesNotMatch(html,/<form id="(?:speech|vision)-form"/);
 for(const id of ['speech-test','vision-test','vision-test-video','speech-clear','vision-clear'])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/globalApi\('recognition',changes\)/);
 assert.match(css,/\.recognition-grid\{grid-template-columns:1fr\}/);
});

test('system settings categories retain every form and expose a bounded delay range',()=>{
 const html=read('index.html'),js=read('ui.js');
 for(const key of ['recognition','notify','access','maintenance']){assert.ok(html.includes('data-settings-tab="'+key+'"'));assert.ok(html.includes('data-settings-page="'+key+'"'));}
 assert.match(html,/id="reply-delay-min" type="number" min="0" max="60"/);
 assert.match(html,/id="reply-delay-max" type="number" min="0" max="60"/);
 assert.match(html,/<form id="wa-form"[\s\S]*?id="reply-delay-min"[\s\S]*?id="reply-delay-max"[\s\S]*?<\/form>/);
 assert.match(js,/payload\.replyDelay=\{min,max\}/);
 assert.doesNotMatch(js,/globalApi\('reply-delay'/);
});

test('account workspace prioritizes session controls and separates maintenance from everyday settings',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 const start=html.indexOf('<section data-panel="accounts"'),end=html.indexOf('<section data-panel="settings"',start),accountHtml=html.slice(start,end);
 assert.match(accountHtml,/<aside class="account-sidebar"[\s\S]*?id="managed-accounts"[\s\S]*?<\/aside>/);
 assert.ok(accountHtml.indexOf('id="gateway-controls"')<accountHtml.indexOf('id="wa-form"'));
 assert.match(accountHtml,/<details id="account-lifecycle" hidden>[\s\S]*?id="archive-account"[\s\S]*?id="delete-account"[\s\S]*?<\/details>/);
 assert.match(js,/\$\('account-lifecycle'\)\.hidden=!account/);
 assert.match(js,/\$\('managed-account-count'\)\.textContent=accountChoices\.length/);
 assert.match(js,/item\.archived\?'已停用':item\.enabled\?'自动回复开启':'自动回复关闭'/);
 assert.match(js,/if\(id===account&&!accountLoadFailed\)return true/);
 assert.match(css,/\.account-sidebar\{min-width:0/);
 assert.match(css,/\.managed-account-title strong\{min-width:0;overflow-wrap:anywhere\}/);
});

test('public brand is AutoMsg while legacy storage and update identifiers remain compatible',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../scripts/lite-host.cjs'),'utf8');
 assert.match(read('index.html'),/<h1>AutoMsg<\/h1>/);
 assert.match(host,/需要完整 AutoMsg 安装包/);
 assert.match(host,/\.automsg-lite-v1/);
});

test('catalogue configuration reuses account-local PDF attachments and chat images support keyboard zoom',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 assert.match(html,/id="catalogue-config"/);assert.match(html,/id="catalogue-media"/);
 assert.match(js,/r\.completionMediaId=id;else\{r\.mediaId=id/);
 assert.match(js,/fillMedia\(select,r\.receptionMode==='quick'\?r\.completionMediaId\|\|r\.mediaId/);assert.match(js,/pdfOnly\?mediaItems\.filter\(m=>m\.mime==='application\/pdf'\)/);assert.doesNotMatch(html,/id="support-template"/);assert.match(html,/配置附件/);
 assert.match(js,/isCurrent\(catalogueScope\)/);assert.match(js,/附件配置已保存并生效/);assert.match(js,/选择附件补发/);
 assert.match(js,/media\.tabIndex=0/);assert.match(js,/previewFile\(url,a\.name/);
 assert.match(js,/previous\?\.contactKey===key/);
 assert.match(js,/history\.chatRows\?\.scope!==scope/);
 assert.match(css,/cursor:zoom-in/);
});

test('chat exposes bounded cursor history, device source labels and visible synchronization state',()=>{
 const html=read('index.html'),js=read('ui.js');
 assert.match(html,/id="load-older-chat"/);
 assert.match(js,/timeline:'1'/);assert.match(js,/nextCursor/);assert.doesNotMatch(js,/已达到当前显示上限/);
 for(const id of ['history-search','history-position','load-newer-chat','return-latest-chat'])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/手机 \/ 其他设备/);assert.match(js,/AutoMsg 自动回复/);assert.match(js,/同步历史中/);
 assert.match(js,/if\(pageChanged\|\|atBottom\)history.scrollTop=history.scrollHeight;else history.scrollTop=oldTop/);
});


test('chat exposes manual intent classification and verified read indicators without duplicate takeover rows',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 assert.ok(html.includes('id="conversation-category"'));assert.ok(js.includes("api('customer-category'"));assert.ok(js.includes('对方已读'));assert.ok(js.includes('receipt_level===2'));assert.ok(!js.includes("'contact-mode'"));assert.ok(css.includes('.receipt-read'));
});


test('inbox keeps recent messages accessible on narrow screens and independent pagination controls',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['inbox-view-switch','show-customers','show-recent','first-page','recent-pagination','recent-first','recent-prev','recent-next','recent-page-number'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(js.includes('data.hasMore'));assert.ok(js.includes('data.recentHasMore'));assert.ok(js.includes('recentPage:inboxQuery.recentPage||1'));assert.ok(js.includes('m.translation||m.body'));
 assert.match(css,/#inbox-workspace:not\(\.has-conversation\)\.show-recent \.chat-pane\{display:flex\}/);
 assert.ok(css.includes('#contacts,#messages{flex:1;min-height:0;max-height:none;overflow:auto'));
 assert.ok(css.includes('#chat-history{flex:1;min-height:90px;max-height:none'));
});


test('compact inbox exposes reset, page counts and jump-to-latest while keeping reply controls reachable',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['customer-page-count','recent-page-count','clear-customer-filters','jump-latest-chat','reply-composer'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(js.includes('function updateChatJump(history)'));assert.ok(js.includes("history.scrollTop=history.scrollHeight;updateChatJump(history)"));assert.ok(js.includes("clearTimeout(searchTimer);resetCustomerFilters()"));
 assert.match(css,/\.recent-content\{display:grid;min-width:0/);assert.match(css,/\.chat-scroll-wrap\{flex:1;min-height:90px/);assert.match(css,/#reply-composer\{flex:none/);
});

test('customer list fixes metadata slots and puts advertising beside the number',()=>{
 const js=read('ui.js'),css=read('ui.css');
 assert.match(js,/number\.append\(ad\)/);assert.match(js,/meta\.append\(country,intent,control\)/);
 assert.match(js,/c\.display_name\|\|c\.name/);assert.doesNotMatch(js,/暂未获取号码 · ID /);
 assert.match(css,/\.contact-number-row>\.contact-ad\{flex:none;margin-left:auto;color:var\(--danger\)/);
 assert.match(css,/\.contact-meta\{grid-column:2;grid-row:3;display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,7\.3em\) 4\.2em/);
 assert.match(css,/\.contact-meta>span\{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
 assert.match(css,/\.contact-meta>\.contact-control-state\{text-align:right\}/);
});
test('PDF preview uses verified blob data and preserves download fallback',()=>{
 const js=read('ui.js'),css=read('ui.css'),server=read('server.cjs');
 assert.match(js,/else if\(await isPreviewPDF\(b\)\)/);
 assert.match(js,/frame\.src=previewURL/);assert.match(js,/open\.rel='noopener noreferrer'/);
 assert.match(js,/download\.textContent='下载 PDF'/);
 assert.match(css,/\.pdf-preview\{display:block;width:100%/);
 assert.match(server,/frame-src blob:;/);assert.match(server,/frame-ancestors 'none'/);
});

test('speech provider choice replaces editable model and endpoint fields',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 for(const id of ['speech-url','speech-model','speech-language'])assert.match(html,new RegExp('<input id="'+id+'" type="hidden"'));
 for(const id of ['speech-cloudflare','speech-siliconflow'])assert.ok(html.includes('id="'+id+'" aria-pressed="false"'));
 assert.ok(html.includes('id="speech-provider-note"'));
 assert.match(html,/data-settings-page="recognition"><section class="settings-card settings-full cloud-health-card"><div class="cloud-health-bar"><h3>云端服务状态与用量<\/h3>/);
 assert.match(js,/chooseSpeechPreset\(siliconflowSpeechURL,siliconflowSpeechModel\)/);
 assert.match(css,/\.recognition-provider button\[aria-pressed=true\]/);
});

test('cloud service status remains expanded and search controls have consistent dimensions',()=>{
 const html=read('index.html'),css=read('ui.css');
 assert.match(html,/class="cloud-health-bar"/);assert.doesNotMatch(html,/<summary>云端服务状态与用量/);
 assert.match(css,/--filter-height:34px/);assert.match(css,/height:var\(--filter-height\);min-height:var\(--filter-height\)/);
 assert.match(css,/\.media-filter\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.ok(html.includes('id="notify-login-link"'));
});

test('recognition settings use two equal-width card rows, with no floating save column',()=>{
 const html=read('index.html'),css=read('ui.css'),js=read('ui.js');
 assert.equal((html.match(/class="settings-card recognition-section"/g)||[]).length,2);
 assert.doesNotMatch(html,/class="recognition-footer"/);
 assert.match(css,/#recognition-form\{grid-column:1\/-1;display:block/);
 assert.match(css,/#recognition-form>\.recognition-grid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.ok(html.includes('id="intent-recognition-priority"'));
 assert.ok(js.includes('普通客户 · 明确需求回复'));
 assert.ok(js.includes('广告客户 · 结束回复'));
 assert.ok(js.includes('r.locales[lang]=quickDefaultLocale(r,lang)'));
 assert.match(js,/progress\.max=reference\.limit/);
 assert.ok(js.includes('本地预算'));assert.ok(js.includes('免费参考'));
});

test('quick language restore retains translated sales, ad and support wording for every supported language',()=>{
 const js=read('ui.js'),templates=require('../src/sales-templates.js'),{languages}=require('../src/localization.cjs');
 const line=js.split('\n').find(s=>s.startsWith('function quickDefaultLocale('));
 assert.ok(line);const restore=new Function('templateLocales','supportReplies','quickSalesReply',line+';return quickDefaultLocale;')(templates.templateLocales,templates.supportReplies,templates.quickSalesReply);
 for(const lang of languages){
  const sales=restore({intent:'Purchase',reply:'fallback'},lang);
  assert.equal(sales.reply,templates.quickSalesReply(lang));assert.equal(sales.completion,templates.quickSalesReply(lang,true));assert.ok(sales.reply&&sales.completion);
  const support=restore({intent:'Support',reply:'fallback'},lang);
  assert.equal(support.reply,templates.supportReplies[lang]||'fallback');
 }
});

test('contact level stays in the name row and its display preference survives reload without filtering',()=>{
 const js=read('ui.js'),css=read('ui.css'),html=read('index.html');
 assert.match(html,/id="show-contact-level" checked><span>显示意向等级/);
 assert.match(js,/heading\.append\(element\('span',levelNames\[c.level\],'contact-level'\)\)/);
 assert.match(css,/\.contact-name-row>\.unread-count\{position:static/);
 assert.match(css,/#contacts\.hide-contact-level \.contact-name-row>\.contact-level\{display:none/);
 const start=js.indexOf('function setupContactLevelDisplay()');
 const init=new Function('$','localStorage',js.slice(start,js.indexOf("$('customer-search').oninput=",start)));
 const prefs=new Map(),storage={getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)};
 let hidden=false;
 const load=()=>{const toggle={checked:true};init(id=>id==='show-contact-level'?toggle:{classList:{toggle:(key,value)=>{assert.equal(key,'hide-contact-level');hidden=value;}}},storage);return toggle;};
 let box=load();assert.equal(hidden,false);box.checked=false;box.onchange();assert.equal(hidden,true);
 box=load();assert.equal(box.checked,false);box.checked=true;box.onchange();assert.equal(hidden,false);assert.equal(load().checked,true);
});


test('customer filter checkboxes are grouped, follow the sort controls, and wrap within narrow panes',()=>{
 const html=read('index.html'),css=read('ui.css');
 const group=html.match(/id="customer-sort"[\s\S]*?id="clear-customer-filters"[\s\S]*?<div class="customer-filter-toggles"[^>]*>([^]*?)<\/div>/);
 assert.ok(group);
 assert.deepEqual([...group[1].matchAll(/<label class="toggle"><input type="checkbox" id="([^"]+)"(?: checked)?><span>[^<]+<\/span><\/label>/g)].map(m=>m[1]),['unread-only','pending-only','search-messages','show-contact-level']);
 assert.match(css,/\.customer-filter-toggles\{grid-column:1\/-1;display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,7\.25rem\),1fr\)\)/);
 assert.match(css,/\.customer-filter-toggles>\.toggle>span\{min-width:0;overflow-wrap:anywhere\}/);
});

test('intent rule editor keeps shared matching ahead of localized reply controls',()=>{
 const js=read('ui.js'),css=read('ui.css');
 const view=js.slice(js.indexOf('function render(){'),js.indexOf("$('rules').addEventListener('input',renderRuleList)"));
 const order=["field(header,'启用规则'","ruleGroup(editor,'识别客户需求')","ruleGroup(editor,'接待设置')","ruleGroup(editor,'回复话术','rule-copy')","labeled(toolbar,'话术语言',picker)",'if(localeEdit)'];
 let prev=-1;
 for(const key of order){const index=view.indexOf(key);assert.ok(index>prev,key);prev=index;}
 assert.match(view,/querySelector\('\[data-rule-locale\]'\)\?\.focus/);
 assert.equal((view.match(/ruleAdvanced\(r\)/g)||[]).length,2);
 assert.match(css,/\.rule-copy-toolbar\{grid-column:1\/-1;display:flex/);
});

test('overview exposes intent periods, accessible counts and selectable trend days',()=>{
 const js=read('ui.js'),css=read('ui.css');
 const between=js.slice(js.indexOf('async function readStats('),js.indexOf('const messageState='));
 const code=between.slice(between.indexOf('function renderInboundTrend('));
 const element=(tag,text='',cls='')=>({tag,text,cls,children:[],style:{},attrs:{},events:{},append(...items){this.children.push(...items);},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this.events[k]=fn;}});
 const document={createElementNS:(_ns,tag)=>element(tag)};
 const periods={all:'全部时间',today:'今日','7d':'最近 7 天','30d':'最近 30 天'};
 const {render,trend}=new Function('element','action','overviewIntentPeriods','document',code+';return {render:renderIntentDistribution,trend:renderInboundTrend};')(element,fn=>fn,periods,document);
 assert.doesNotMatch(between,/接待效率|avgManualMs/);
 assert.match(css,/prefers-reduced-motion:no-preference/);
 assert.match(render(null).children[1].text,/选择账号/);
 const panel=render({purchase:4,distributor:2,oem:0,support:1},'7d'),[heading,ring,legend]=panel.children;
 assert.equal(heading.children[1].value,'7d');
 assert.deepEqual(heading.children[1].children.map(x=>x.value),['all','today','7d','30d']);
 assert.match(ring.style.background,/conic-gradient/);assert.equal(ring.children[0].children[0].text,'7');
 assert.deepEqual(legend.children.map(row=>[row.children[1].text,row.children[2].text]),[['购买','4 人'],['代理','2 人'],['OEM/ODM','0 人'],['技术支持','1 人']]);
 assert.equal(render({}).children[1].style.background,undefined);
 const graph=trend([{date:'2026-12-16',messages:18},{date:'2026-12-17',messages:7}]);
 const detail=graph.children[0].children[1],hover=graph.children[2].children[1].children[0];
 hover.events.pointerenter();
 assert.match(detail.textContent,/2026-12-16.*18 条/);
 const second=graph.children[3].children[1].children[0];
 second.events.focus();
 assert.match(detail.textContent,/2026-12-17.*7 条/);
 second.events.blur();assert.equal(detail.textContent,'');
});


test('maintenance groups update, logs and diagnostics while retaining all controls',()=>{
 const html=read('index.html'),css=read('ui.css');
 const view=html.slice(html.indexOf('data-settings-page="maintenance"'),html.indexOf('</section><section data-panel=',html.indexOf('data-settings-page="maintenance"')));
 assert.equal((view.match(/<section class="settings-card/g)||[]).length,3);
 for(const id of ['installed-version','check-update','apply-update','migration-import','vps-migration','update-proxy','update-automatic','save-update-settings','refresh-logs','system-diagnostics','log-days','save-log-days','clear-logs','runtime-health-refresh','runtime-health','notification-failures','intent-corrections','task-diagnostics'])assert.equal((view.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 assert.match(view,/<summary>运行健康<\/summary>/);
 assert.match(view,/<summary>更多记录<\/summary>/);
 assert.match(view,/不含客户原文或密钥/);
 assert.match(css,/\[data-settings-page=maintenance\] \.maintenance-card/);
});

test('compact recognition copy retains service routing, budgets and protected defaults',()=>{
 const html=read('index.html'),css=read('ui.css');
 const card=html.slice(html.indexOf('data-settings-page="recognition"'),html.indexOf('data-settings-page="notify"'));
 for(const id of ['speech-budget','vision-video','intent-recognition-budget','translation-budget','translation-region'])assert.ok(card.includes('id="'+id+'"'),id);
 for(const phrase of ['语音发送至指定识别服务','识别失败不自动回复','文字未匹配才发送画面','5 MB','文本发送至 Azure','不参与自动回复','本地兜底','号码字段','人工接管优先'])assert.ok(card.includes(phrase),phrase);
 assert.equal((card.match(/class="recognition-pair"/g)||[]).length,6);
 assert.match(css,/recognition\] \.settings-actions\{grid-column:1\/-1\}/);
});

test('speech and vision settings have no nested disclosure and keep explicit local budget',()=>{
 const html=read('index.html');const from=html.indexOf('<section class="settings-card recognition-section"'),to=html.indexOf('<h3>意向识别</h3>',from),view=html.slice(from,to);
 assert.doesNotMatch(view,/<details\b/);assert.match(view,/本机用量保护，不是云服务免费额度/);
 for(const id of ['speech-budget','speech-clear-key','speech-clear','vision-clear-key','vision-clear','recognition-save'])assert.equal((view.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
});

test('all workspaces share one visible page heading and keep useful subsection labels',()=>{
 const html=read('index.html'),css=read('ui.css');
 assert.match(html,/<h2 id="page-title"[^>]*>客户消息<\/h2>/);
 for(const panel of ['overview','accounts','inbox','media','rules','settings']){
  assert.ok(html.includes('data-panel="'+panel+'" aria-labelledby="page-title"'),panel);
 }
 for(const label of ['数据总览','客户消息','意向规则','素材库','账号管理','系统设置']){
  assert.ok(!html.includes('<h2>'+label+'</h2>'),label);
 }
 for(const id of ['counts','media-count','rule-count','new-account','refresh-inbox'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(css,/\.page-title\{display:block;[^}]*font-weight:750/);
 assert.doesNotMatch(css,/\.page-title\{display:none/);
});

test('conversation trace deduplicates labels and suppresses direct reception during takeover',()=>{
 const vm=require('node:vm'),js=read('ui.js');
 const declaration=name=>js.match(new RegExp('function '+name+'\\([^\\n]*?\\)\\{[\\s\\S]*?\\n\\}'))?.[0];
 const reason=declaration('intentReason');
 const context={replyLanguages:[['en','English']]};
 vm.runInNewContext(reason+'\n'+declaration('conversationDecision')+'\n'+declaration('chatInboundResult'),context);
 const trace=JSON.stringify({kind:'explicit_request',intent:'Support',quick:true,language:'en'});
 assert.equal(context.conversationDecision(trace,'sent'),'Support · 明确需求 · 直接接待 · English');
 assert.equal(context.conversationDecision(trace,'paused'),'Support · 明确需求 · English');
 assert.equal(context.conversationDecision('{"kind":"unmatched"}','paused'),'');
 assert.equal(context.conversationDecision('{"kind":"handoff_context","intent":"Purchase","context":"quantity"}','paused'),'Purchase · 人工接管 · 回复采购数量');
 assert.equal(context.chatInboundResult({state:'paused',error:'人工接管中 · 未自动回复'}),'人工接管 · 未自动回复');
 assert.equal(context.chatInboundResult({state:'paused',error:'其他设备已发送消息 · 自动回复已暂停'}),'其他设备接管 · 未自动回复');
 assert.match(js,/draft.value=suggestion;draft.focus\(\)/);
});

test('only setup supplies admin and normal login preserves browser-filled fields',()=>{
 const html=read('index.html'),js=read('ui.js');
 for(const [id,hint] of [['username','username'],['password','current-password']]){
  const input=html.match(new RegExp('<input id="'+id+'"[^>]*>'))[0];
  assert.doesNotMatch(input,/\svalue=/);
  assert.ok(input.includes('autocomplete="'+hint+'"'));
 }
 const fields={username:{value:''},password:{value:''},'signed-user':{},'self-password':{},'auth-form':{reset(){fields.username.value=fields.password.value='';}}};
 const ctx={document:{body:{classList:{toggle(){}}}},$:id=>fields[id],setup:false,signedUser:null};
 const apply=require('node:vm').runInNewContext(js.slice(js.indexOf('function applyIdentity('),js.indexOf('function showUsers('))+'\napplyIdentity',ctx);
 apply(null);assert.equal(fields.username.value,'');assert.equal(fields.username.readOnly,false);
 fields.username.value='manager';fields.password.value='saved';
 apply(null);assert.equal(fields.username.value,'manager');assert.equal(fields.password.value,'saved');
 ctx.setup=true;apply(null);assert.equal(fields.username.value,'admin');assert.equal(fields.username.readOnly,true);
 ctx.setup=false;apply({username:'manager',role:'admin'});apply(null);
 assert.equal(fields.username.value,'');assert.equal(fields.password.value,'');assert.equal(fields.username.readOnly,false);
});

test('mobile inbox toggles filters without resetting selection and hides redundant footers',()=>{
 const js=read('ui.js'),css=read('ui.css'),html=read('index.html');
 assert.ok(html.includes('aria-expanded="false" aria-controls="customer-options"'));
 const code=js.slice(js.indexOf("$('mobile-filters').onclick="),js.indexOf('function setInboxView('));
 let open=false,expanded;
 const controls={'mobile-filters':{setAttribute:(k,v)=>{assert.equal(k,'aria-expanded');expanded=v;}},
  'customer-options':{classList:{toggle:key=>{assert.equal(key,'expanded');return open=!open;}}}};
 new Function('$',code)(id=>controls[id]);
 controls['mobile-filters'].onclick();assert.equal(expanded,'true');
 controls['mobile-filters'].onclick();assert.equal(expanded,'false');
 assert.ok(css.includes('#customer-options:not(.expanded){display:none}'));
 assert.ok(css.includes('#inbox-workspace .single-page'));
 assert.ok(js.includes('page===1&&$(\'next-page\').disabled'));
});

test('workspace navigation keeps a single menu through collapse, mobile selection and desktop resize',()=>{
 const js=read('ui.js');
 const code=js.slice(js.indexOf('function setupWorkspaceNavigation(){'),js.indexOf('function applyTheme(value){'));
 const classes=new Set(),store=new Map(),nodes={},narrow={matches:false,addEventListener(_,fn){this.sync=fn;}};
 const body={classList:{contains:c=>classes.has(c),remove:c=>classes.delete(c),toggle(c,set){if(set)classes.add(c);else classes.delete(c);}}};
 function control(id){
  return nodes[id]={addEventListener(k,fn){this[k]=fn;},setAttribute(k,v){this[k]=v;},append(n){n.parentElement=this;},prepend(n){n.parentElement=this;}};
 }
 const dashboard=control('dashboard'),nav=control('nav'),drawer=control('nav-drawer'),toggle=control('nav-toggle');
 control('nav-close');control('profile-menu');
 dashboard.prepend(nav);
 nav.querySelectorAll=()=>[];nav.querySelector=()=>null;
 drawer.showModal=()=>{drawer.open=true;};
 const events={};
 drawer.addEventListener=(k,fn)=>{events[k]=fn;};
 drawer.close=()=>{drawer.open=false;events.close();};
 const window={matchMedia:()=>narrow,scrollTo(){}},document={body,addEventListener(){}};
 const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
 new Function('$','document','window','localStorage',code)(id=>nodes[id],document,window,storage);
 toggle.onclick();
 assert.equal(toggle['aria-expanded'],'false');assert.ok(classes.has('compact-nav'));
 assert.equal(store.get('automsg-compact-nav'),'1');
 narrow.matches=true;narrow.sync();
 assert.ok(!classes.has('compact-nav'));
 toggle.onclick();assert.equal(nav.parentElement,drawer);assert.equal(toggle['aria-expanded'],'true');
 nav.click({target:{closest:()=>true}});
 assert.equal(nav.parentElement,dashboard);assert.equal(toggle['aria-expanded'],'false');
 toggle.onclick();narrow.matches=false;narrow.sync();
 assert.equal(drawer.open,false);assert.equal(nav.parentElement,dashboard);assert.ok(classes.has('compact-nav'));
});
