'use strict';
const {randomInt}=require('node:crypto');
function validateDelay(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||!Number.isInteger(input.min)||!Number.isInteger(input.max)||input.min<0||input.max>60||input.min>input.max)throw Error('回复延迟须为 0–60 秒的整数，最短时间不能大于最长时间');
 return {min:input.min,max:input.max};
}
function publicDelay(input){try{return validateDelay(input);}catch{return {min:0,max:0};}}
function delayMs(input,random=randomInt){const {min,max}=publicDelay(input);return (min===max?min:random(min,max+1))*1000;}
module.exports={validateDelay,publicDelay,delayMs};
