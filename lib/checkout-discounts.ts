import { z } from "zod";

/** Discounts apply to an entire cart line (all its units), before the
 * checkout-wide discount. Integers only; percentage reductions round down. */
export const discountSpecSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("yen"), value: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict(),
  z.object({ mode: z.literal("percent"), value: z.number().int().min(0).max(100) }).strict(),
]);
export type DiscountSpec = z.infer<typeof discountSpecSchema>;
export type DiscountMode = DiscountSpec["mode"];
export type DiscountLine = {price:number;quantity:number;discount?:DiscountSpec};
const invalid = () => Error("数量・値引き・お預かりを確認してください");
function integer(n:number) {
  if (!Number.isSafeInteger(n) || n < 0) throw invalid();
  return n;
}
export function discountYen(base:number, spec?:DiscountSpec) {
  integer(base);
  if(!spec) return 0;
  const value=integer(spec.value);
  if(spec.mode==="percent"){
    if(value>100)throw invalid();
    return Number(BigInt(base)*BigInt(value)/BigInt(100));
  }
  if(spec.mode!=="yen" || value>base)throw invalid();
  return value;
}
export function lineDiscounts(lines:readonly DiscountLine[]) {
  if(!lines.length)throw invalid();
  let gross=0, subtotal=0;
  const lineAmounts=lines.map(line=>{
    if(!integer(line.quantity))throw invalid();
    const original=integer(integer(line.price)*line.quantity);
    const reduction=discountYen(original,line.discount);
    gross=integer(gross+original);
    const basis=original-reduction;
    subtotal=integer(subtotal+basis);
    return {original,reduction,basis};
  });
  return {gross,subtotal,lineAmounts};
}
/** Preserve the legacy cumulative rounding allocation for the checkout-wide
 * reduction, but use each line's already-discounted amount as the weight. */
export function allocateDiscountedNets(bases:readonly number[],total:number) {
  let base=bases.reduce((sum,n)=>integer(sum+integer(n)),0), remaining=integer(total);
  const denominator=base;
  if(remaining>base)throw invalid();
  return bases.map(value=>{
    base-=value;
    const net=remaining-(denominator?Number(BigInt(base)*BigInt(total)/BigInt(denominator)):0);
    remaining-=net;
    return net;
  });
}
export function calculateDiscounts(lines:readonly DiscountLine[],cartDiscount:DiscountSpec){
  const {gross,subtotal,lineAmounts}=lineDiscounts(lines);
  const whole=discountYen(subtotal,cartDiscount),total=subtotal-whole;
  const nets=allocateDiscountedNets(lineAmounts.map(l=>l.basis),total);
  return {gross,subtotal,whole,total,discount:gross-total,lineAmounts,nets};
}
export function discountLines(cart:readonly {p:{price:number};q:number;discount?:DiscountSpec}[]):DiscountLine[]{
  return cart.map(line=>({price:line.p.price,quantity:line.q,discount:line.discount}));
}
export function cartTotals(cart:Parameters<typeof discountLines>[0],value:string|number,mode:DiscountMode="yen"){
  return calculateDiscounts(discountLines(cart),{mode,value:Number(value)});
}
export function safeCartTotals(cart:Parameters<typeof discountLines>[0],value:string|number,mode:DiscountMode="yen"){
  try{return cartTotals(cart,value,mode);}catch{return undefined;}
}

/** A backup/share may return rows in a different order. Verify persisted
 * gross/discount/net and each line's bound without redistributing cents. */
export function verifyDiscountSnapshot(sale:{discount:number;total:number;cartDiscount?:DiscountSpec},items:readonly {price:number;quantity:number;net:number;lineDiscount?:DiscountSpec}[]){
  if(!sale.cartDiscount) return !items.some(item=>item.lineDiscount!==undefined);
  try{
    const result=calculateDiscounts(items.map(i=>({price:i.price,quantity:i.quantity,discount:i.lineDiscount})),sale.cartDiscount);
    return result.discount===sale.discount&&result.total===sale.total&&items.reduce((n,i,index)=>{
      if(!Number.isSafeInteger(i.net)||i.net<0||i.net>result.lineAmounts[index].basis)throw invalid();
      return integer(n+i.net);
    },0)===sale.total;
  }catch{return false;}
}
