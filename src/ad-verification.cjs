'use strict';
const {runConversation}=require('./reception-tools.cjs');

// Synthetic scenarios, separate from customer holdouts and never embedded.
// Check the actual two-choice menu and the configured outgoing media.
const scenarios=[
 ['1','Purchase'],
 ['2','Distributor'],
 ['我想先購買一台攝影機','Purchase'],
 ['暫時不想採購產品','ad_wait'],
 ['Do you offer dual-lens cameras?','Technical parameter inquiry'],
 ['Do you have both dual and triple lens models?','Technical parameter inquiry'],
 ['I would like to purchase CCTV cameras','Purchase'],
 ['Please ship us three camera samples','Purchase'],
 ['I want to become your regional distributor','Distributor'],
 ['Saya ingin menjadi pengedar','Distributor'],
 ['我们希望成为你们的代理商','Distributor'],
 ['बितरक कसरी बन्ने?', 'Distributor'],
 ['ডিলার হতে কী করতে হবে?', 'Distributor'],
 ['Macam mana nak jadi pengedar?', 'Distributor'],
 ['नजिकको डिलर कहाँ छ?', 'Local distributor inquiry'],
 ['ডিলার হতে চাই না', 'ad_wait'],
 ['Hlo!', 'menu_followup'],
 ['Where is your local distributor in Kenya?','Local distributor inquiry'],
 ['আমি ডিভিআর পাসওয়ার্ড ভুলে গেছি','Support'],
 ['I cannot log in','Support'],
 ['Can u speak manderin?','language_preference'],
 ['Thank u!','acknowledgement'],
 ['9','ad_wait'],
 ['4 pic','ad_wait'],
 ['I only need a camera for my own use','Purchase'],
 ['For my own personal use','Purchase'],
 ['Saya nak beli untuk kegunaan sendiri','Purchase'],
 ['আমি নিজের জন্য কিনতে চাই','Purchase'],
 ['We want to resell your cameras in our region','Distributor'],
 ['I would like to distribute your products as a dealer','Distributor'],
 ['我想在当地经销你们的产品','Distributor'],
 ['Saya ingin menjual semula produk anda','Distributor'],
 ['আমি আপনাদের পণ্য বিক্রি করতে চাই','Distributor'],
 ['How far can this camera see at night?','Technical parameter inquiry'],
 ['Do these cameras support ONVIF?','Technical parameter inquiry'],
 ['My camera is not recording','Support']
];
function verifyAdMenu(matcher,clock){
 const options={clock,advertisement:true};
 const opening=runConversation(matcher,['Hello'],options)[0];
 if(opening.reason?.kind!=='ad_choice'||opening.state!=='directory')return {available:false,rows:[]};
 const rows=scenarios.map(([text,expected])=>{
  const turn=runConversation(matcher,['Hello',text],options)[1];
  const kind=turn.reason?.kind;
  const actual=turn.state==='directory'?kind:turn.intent==='Technical support'?'Support':turn.intent;
  const attachment=!!turn.mediaId;
  const passed=actual===expected&&(!attachment||['Purchase','Distributor'].includes(expected))&&
   (expected!=='language_preference'||turn.language==='zh')&&
   (!['acknowledgement','ad_wait','menu_followup'].includes(expected)||!turn.reply);
  return {text,expected,actual:actual||'',attachment,passed};
 });
 return {available:true,rows};
}
module.exports={verifyAdMenu};
