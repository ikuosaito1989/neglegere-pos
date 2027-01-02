import {expect,test} from "vitest";
import sharp from "sharp";
import {decodeProductImage,productImageMaxSide,validProductImage} from "../lib/product-image";
import {photo,paymentQr} from "../lib/db";
import {validate} from "../lib/backup";
import {imageSha256} from "../lib/shared-confirmed-mutation";
import {createHash} from "node:crypto";
const url=(mime:string,bytes:Buffer)=>"data:"+mime+";base64,"+bytes.toString("base64");
const image=(width:number,height:number)=>sharp({create:{width,height,channels:3,background:"#aced64"}});
test("product WebP accepts real single 640px frame, preserves legacy JPEG and hashes bytes",async()=>{
 const webp=await image(640,480).webp({quality:75}).toBuffer(),jpeg=await image(960,720).jpeg().toBuffer();
 const src=url("image/webp",webp),old=url("image/jpeg",jpeg);
 expect(decodeProductImage(src)?.mime).toBe("image/webp");
 expect(decodeProductImage(old)?.mime).toBe("image/jpeg");
 const meta={id:"P0000000000000001",createdAt:1,updatedAt:2};
 expect(photo.parse({...meta,src}).src).toBe(src);
 expect(photo.parse({...meta,src:old}).src).toBe(old);
 expect(paymentQr.safeParse({...meta,name:"QR",src}).success).toBe(false);
 expect(paymentQr.safeParse({...meta,name:"QR",src:old}).success).toBe(true);
 expect(await imageSha256(src)).toBe(createHash("sha256").update(webp).digest("hex"));
});
test("new WebP rejects wrong bytes, truncated container and images exceeding 640px",async()=>{
 const webp=await image(64,64).webp().toBuffer(),jpeg=await image(64,64).jpeg().toBuffer(),large=await image(productImageMaxSide+1,1).webp().toBuffer();
 for(const src of [url("image/webp",jpeg),url("image/jpeg",webp),url("image/webp",webp.subarray(0,-1)),url("image/webp",large),"data:image/webp;base64,AAAA"]){
  expect(validProductImage(src)).toBe(false);
 }
});

test("backups retain both WebP and historical JPEG data URLs without rewriting",async()=>{
 const assets=[url("image/webp",await image(64,64).webp().toBuffer()),url("image/jpeg",await image(960,720).jpeg().toBuffer())];
 const products=assets.map((_,i)=>({id:"P"+String(i+1).padStart(16,"0"),productNumber:i+1,name:"商品"+i,stock:null,category:"",taxRate:0,price:100,createdAt:1,updatedAt:1}));
 const productImages=products.map((p,i)=>({id:p.id,src:assets[i],createdAt:1,updatedAt:1}));
 const backup={format:"neglegere-pos",version:17,products,productImages,sales:[],saleItems:[],categories:[],settings:[]};
 expect(validate(JSON.stringify(backup)).productImages.map(p=>p.src)).toEqual(assets);
});
