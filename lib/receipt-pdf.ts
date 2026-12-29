import {canvasPngBytes} from "./pdf-canvas";
import { browserWorkBudget,yieldToBrowser } from "./loading";
import { formatProductNumber } from "./product-number";
import { PDFDocument } from "pdf-lib";
import { receiptBreakdown,receiptDate,type ReceiptFields,type ReceiptSnapshot } from "./receipt-model";
import { yen } from "./store";
export async function receiptPdf(snapshot:ReceiptSnapshot,fields:ReceiptFields){
 const checkpoint=browserWorkBudget();
 const {sale,items}=snapshot,title=fields.kind==="itemized"?"明細レシート":"領収書";
 const doc=await PDFDocument.create(),canvas=document.createElement("canvas"),width=794,height=1122,margin=48,right=width-margin;
 canvas.width=width*2;canvas.height=height*2;
 const context=canvas.getContext("2d");if(!context)throw Error("PDFを描画できませんでした");
 const ctx=context;ctx.scale(2,2);ctx.textBaseline="top";
 let y=0,page=0;
 function font(size:number,bold=false){ctx.font=(bold?"bold ":"")+size+"px sans-serif";}
 function wrap(value:string,max:number){const result:string[]=[];let row="";for(const char of value){if(row&&ctx.measureText(row+char).width>max){result.push(row);row="";}row+=char;}result.push(row);return result;}
 function line(value:string,x=margin,align:CanvasTextAlign="left"){ctx.textAlign=align;ctx.fillText(value,x,y);ctx.textAlign="left";}
 function rule(){ctx.strokeStyle="#cbd5e1";ctx.beginPath();ctx.moveTo(margin,y);ctx.lineTo(right,y);ctx.stroke();y+=12;}
 function start(){ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);ctx.fillStyle="#172033";y=margin;font(26,true);line(title+(snapshot.reissued?"（再発行）":""),width/2,"center");y+=46;font(14);line(receiptDate(sale.createdAt));y+=24;font(12);if(snapshot.issuedAt!==undefined){line("初回発行日 "+receiptDate(snapshot.issuedAt));y+=22;}y+=8;}
 async function finish(){font(12);ctx.textAlign="center";ctx.fillText(String(++page),width/2,height-33);ctx.textAlign="left";await checkpoint();const image=await doc.embedPng(await canvasPngBytes(canvas));doc.addPage([595.28,841.89]).drawImage(image,{width:595.28,height:841.89});}
 async function need(n:number){if(y+n>height-margin-30){await finish();start();}}
 async function paragraph(value:string,size=16,bold=false){font(size,bold);for(const row of wrap(value,right-margin)){await need(size+8);font(size,bold);line(row);y+=size+8;}}
 async function row(label:string,value:string){await need(27);font(16);line(label);line(value,right,"right");y+=26;}
 start();if(fields.recipient)await paragraph(fields.recipient+" 様",21,true);
 font(38,true);line(yen(sale.total)+"－",width/2,"center");y+=62;rule();
 if(fields.purpose)await paragraph("但し　"+fields.purpose);
 await paragraph("上記正に領収いたしました。");await paragraph("内訳",16,true);
 for(const tax of receiptBreakdown(items)){await row(tax.rate?tax.rate+"％対象（税込）":"税設定なし",yen(tax.value));if(tax.rate)await row("内消費税額",yen(tax.tax));}
 await paragraph("お支払い方法："+sale.method);
 if(fields.kind==="itemized"){await need(64);rule();await paragraph("商品明細",18,true);for(const item of items){await paragraph((item.productNumber !== undefined ? "No."+formatProductNumber(item.productNumber)+"　" : "")+item.name,16,true);await paragraph(yen(item.price)+" × "+item.quantity+"点　"+(item.taxRate?item.taxRate+"%対象":"税設定なし"));await row("値引き後",yen(item.net));await need(12);rule();await checkpoint();}if(sale.discount)await row("値引き合計",yen(sale.discount));}
 await need(60);rule();await paragraph(fields.issuer,19,true);if(fields.address)await paragraph(fields.address,14);if(fields.phone)await paragraph("電話 "+fields.phone,14);if(fields.registration)await paragraph("登録番号 "+fields.registration,14);
 await finish();await yieldToBrowser();const result=await doc.save();canvas.width=canvas.height=0;return new File([new Uint8Array(result)],title+"_"+new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(sale.createdAt).replace(/[^0-9]+/g,"-").replace(/-$/,"")+".pdf",{type:"application/pdf"});
}
