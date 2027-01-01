'use strict';
const {reportedFault,denied,policy,trade,contact,commercial,norm,clauses}=require('./business-brief.cjs');
const {prompts}=require('./followup-copy.cjs');

// Require a first-person goal AND a separate, compatible request. No
// predicted score, account history, or isolated keyword is authority to send.
const partnership=/\b(?:we|i) (?:plan|intend|would like|want|wish|seek|are looking|am looking) to (?:resell|distribute|market) your (?:products|cameras|equipment)|\b(?:become|becoming) (?:an? |your |national |official |authorized |regional ){0,5}(?:dealer|distributor|reseller)\b|(?:我们|我)(?:计划|希望|想)(?:销售|分销|代理|经销)(?:贵司|你们的|贵公司的)产品|(?:queremos|quiero|deseamos|gostaríamos de) (?:revender|distribuir) (?:sus|vuestros|seus) (?:productos|produtos)|(?:nous souhaitons|je souhaite) (?:revendre|distribuer) vos produits|(?:kami|saya) (?:ingin|mahu) (?:menjual semula|menjual kembali|mengedarkan|mendistribusikan) produk anda|(?:chúng tôi|tôi) muốn phân phối sản phẩm của (?:bạn|quý công ty)|(?:نريد|أريد|نرغب في) توزيع منتجاتكم|আমরা আপনাদের পণ্য (?:বিতরণ|বিক্রি) করতে চাই|हामी तपाईंका उत्पादन वितरण गर्न चाहन्छौं/u;
const support=/\b(?:need technical support|please (?:help|repair)|necesito soporte técnico|preciso de suporte técnico|besoin d'assistance technique|perlukan sokongan teknikal|perlu dukungan teknis|cần hỗ trợ kỹ thuật)|需要技术支持|请帮我维修|أحتاج إلى الدعم الفني|সাপোর্ট দরকার|प्राविधिक सहायता चाहिन्छ/u;
const block=/(?:https?:|www\.|@|["“”]|转发|假如|如果|不要联系|不用了|已解决|不需要|取消|退订|لا أريد|لا تتصل|চাই না|चाहन्न|\b(?:stop|unsubscribe|cancel|ignore|hypothetical|example|forwarded|said|quoted|resolved|fixed|no longer|not interested|never|if|unless|do not|don't|don't need|no need|not looking|instead of|no quiero|não quero|ne veux pas|tidak ingin|tak mahu|không muốn|oem|odm|private label|password|refund|complaint|repair policy)\b)/u;
const dealerText={
 en:'Sorry for the mix-up. We understand you’re asking about distributing our products and the terms of cooperation. Thank you for sharing your plans.',
 zh:'抱歉，刚才理解有误。我们了解到您希望经销我们的产品并咨询合作条件，感谢您介绍业务计划。',
 es:'Disculpe la confusión. Entendemos que desea distribuir nuestros productos y conocer las condiciones de colaboración. Gracias por compartir sus planes.',
 fr:'Veuillez nous excuser pour la confusion. Nous avons bien compris votre demande de distribution et de renseignements sur nos conditions de partenariat.',
 pt:'Desculpe pela confusão. Entendemos que deseja distribuir nossos produtos e conhecer as condições de parceria. Agradecemos por compartilhar seus planos.',
 ar:'نعتذر عن سوء الفهم. فهمنا أنكم تودون توزيع منتجاتنا ومعرفة شروط التعاون. شكراً لمشاركتنا خططكم.',
 bn:'ভুল বোঝাবুঝির জন্য দুঃখিত। বুঝতে পেরেছি আপনি আমাদের পণ্য বিতরণ ও অংশীদারিত্বের শর্ত জানতে চান। আপনার পরিকল্পনা জানানোর জন্য ধন্যবাদ।',
 ne:'गलत बुझाइका लागि क्षमा चाहन्छौँ। तपाईं हाम्रा उत्पादन वितरण गर्न र सहकार्यका सर्त जान्न चाहनुहुन्छ भन्ने बुझ्यौँ। योजना बताउनुभएकोमा धन्यवाद।',
 ms:'Maaf atas salah faham tadi. Kami faham anda ingin mengedarkan produk kami dan mengetahui syarat kerjasama. Terima kasih kerana berkongsi rancangan anda.',
 id:'Maaf atas kesalahpahaman tadi. Kami memahami Anda ingin mendistribusikan produk kami dan mengetahui syarat kerja sama. Terima kasih telah menyampaikan rencana Anda.',
 vi:'Xin lỗi vì sự nhầm lẫn. Chúng tôi hiểu bạn muốn phân phối sản phẩm của chúng tôi và tìm hiểu điều kiện hợp tác. Cảm ơn bạn đã chia sẻ kế hoạch.'
};
const key={Distributor:'distributor',Purchase:'purchase',Support:'support','OEM/ODM':'oem'};
function assessFirst(body,from){
 if(!Object.hasOwn(key,from)||!body||body.length>12000)return '';
 const t=norm(body).replace(/\b(?:do not|don't) want to be limited to\b/gu,'want to go beyond');
 if(denied.test(t)||block.test(t))return '';
 const parts=clauses(t),problem=reportedFault(t),goal=parts.findIndex(x=>partnership.test(x));
 if(from==='Support'&&goal>=0&&!problem&&!support.test(t)&&policy.test(t)&&parts.some((x,i)=>i!==goal&&trade.test(x)))return 'Distributor';
 if(from!=='Support'&&problem&&goal<0&&!policy.test(t)&&!trade.test(t)&&parts.some(x=>support.test(x))&&
    !/(?:\b(?:buy|purchase|order|quotation|price|warranty terms|want to become)\b|报价|采购|购买|询价)/u.test(t))return 'Support';
 return '';
}
function suspect(body,from,diagnostic){
 const s=norm(body);
 return !!key[from]&&!!diagnostic?.first&&key[from]!==diagnostic.first&&contact.test(s)&&commercial.test(s);
}
function reviewPlan(set,body,from,language,clock){
 if(!Object.hasOwn(prompts,language))return null;
 const target=assessFirst(body,from);if(!target)return null;
 const rule=set.quickFor?.(key[target],body,clock);
 if(!rule||!rule.handoff||rule.intent!==target||rule.menu===false||rule.mode!=='contains'||rule.receptionMode!=='quick')return null;
 const text=target==='Distributor'?dealerText[language]:prompts[language].support;
 return text?{target,ruleId:rule.id,text,level:rule.level||'normal'}:null;
}
module.exports={reviewPlan,assessFirst,suspect};
