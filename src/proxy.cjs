'use strict';
function proxyURL(value){
 if(value===undefined||value===null||value==='')return '';
 if(typeof value!=='string'||value.length>512)throw Error('代理地址无效');
 const u=new URL(value.trim());
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.port||!u.hostname.includes('.')||/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)||/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':'))throw Error('请输入 HTTPS 下载代理地址');
 return u.href.replace(/\/+$/,'')+'/';
}
module.exports={proxyURL};
