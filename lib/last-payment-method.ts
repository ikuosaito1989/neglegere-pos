import type { PaymentQr } from "./db";
import { isBuiltinPaymentMethod, paymentMethodChoices } from "./payment-methods";
import { sessionHash } from "./shared-offline";

// Store only the choice identifier and a fingerprint of the QR configuration,
// never an image, amount, cart, credential or completed/paid state. The key is
// device-local and tied to the authorized database and actor/role.
export type LastPaymentMethod = {id:string;qrFingerprint?:string};
export type LastPaymentScope = {database:string;key:string;shared:boolean;verify:()=>void};
export type InitialPaymentChoice = {id:string;qr?:PaymentQr};

export function lastPaymentKey(scope:Pick<LastPaymentScope,"database"|"key"|"shared">) {
  return (scope.shared?"pos.lastPayment.shared:":"pos.lastPayment.local:")+JSON.stringify([scope.database,scope.key]);
}

const paymentFingerprint=(qr:PaymentQr)=>sessionHash(JSON.stringify([qr.id,qr.name,qr.src,qr.createdAt,qr.updatedAt]));

function validPreference(value:unknown):value is LastPaymentMethod {
  if (!value || typeof value!=="object" || !("id" in value) || typeof value.id!=="string" || !value.id || value.id.length>512) return false;
  const fingerprint="qrFingerprint" in value?value.qrFingerprint:undefined;
  return isBuiltinPaymentMethod(value.id)?fingerprint===undefined:typeof fingerprint==="string"&&/^[a-f0-9]{64}$/.test(fingerprint);
}

// Called when staging a new checkout. Replays use the descriptor already
// staged in the committing draft, not the current display name or image.
export async function completedPaymentDescriptor(payment:{method:string;cashPayment:boolean},qr?:PaymentQr):Promise<LastPaymentMethod|undefined> {
  if (qr) {
    if(payment.cashPayment||payment.method!==qr.name||isBuiltinPaymentMethod(qr.id))return undefined;
    return {id:qr.id,qrFingerprint:await paymentFingerprint(qr)};
  }
  return isBuiltinPaymentMethod(payment.method)&&payment.cashPayment===(payment.method==="現金")?{id:payment.method}:undefined;
}

export function rememberLastPayment(scope:LastPaymentScope,value:LastPaymentMethod|undefined,storage?:Storage) {
  // Optional device preference must never make a durably completed sale
  // appear to have failed, including quota/private-browser restrictions.
  try{
    if(!validPreference(value))return;
    scope.verify();
    (storage??localStorage).setItem(lastPaymentKey(scope),JSON.stringify(value));
  }catch{/* The next checkout safely falls back to cash. */}
}

export async function initialPaymentChoice(scope:LastPaymentScope,qrs:readonly PaymentQr[],storage?:Storage):Promise<InitialPaymentChoice>{
  scope.verify();
  let value:unknown;
  try{value=JSON.parse((storage??localStorage).getItem(lastPaymentKey(scope))??"null");}catch{/* no usable preference */}
  if(!validPreference(value))return {id:"現金"};
  if(isBuiltinPaymentMethod(value.id))return {id:value.id};
  const qr=paymentMethodChoices(qrs).find(choice=>choice.id===value.id)?.qr;
  const matches=qr&&await paymentFingerprint(qr)===value.qrFingerprint;
  scope.verify();
  // An unavailable or edited QR must be deliberately reselected. No old
  // data URL or guessed payment is presented or recorded.
  return matches?{id:value.id,qr}:{id:value.id};
}
