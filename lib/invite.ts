export function invitationMessage(stores: string[], code: string) {
  return `【ぽす｜店舗への招待】

${stores.join("、")}に招待されました。

招待コード：${code}
有効期限：発行から30分（1回限り）

普段お使いのアプリ版またはWeb版の「ぽす」を開き、設定画面の「店舗に参加する」から招待コードを入力してください。

Web版を開く
https://pos.neglegere.com/`;
}

/** Accept only the existing 8-character invitation code or a legacy link
 * explicitly belonging to this POS. Never follow a QR-supplied URL. */
export function invitationCode(input: string): string | undefined {
  const text=input.trim();
  if(/^[A-Z0-9]{8}$/i.test(text))return text.toUpperCase();
  try {
    const url=new URL(text);
    if(url.origin!=="https://pos.neglegere.com"||url.username||url.password||url.search||
      !["/","/invite","/invite/"].includes(url.pathname))return;
    const match=/^#invite=([A-Z0-9]{8})$/i.exec(url.hash);
    if(match)return match[1].toUpperCase();
  }catch{/* Not an invitation link. */}
}

/** Web Share cancellation is not a failure. Some WebKit versions supply the
 * specific cancellation message rather than a standard AbortError name. */
export function shareCancelled(error: unknown): boolean {
  if(typeof error==="string")return /^Abort due to cancellation of share\.?$/i.test(error.trim());
  if(!error||typeof error!=="object")return false;
  const value=error as {name?:unknown;message?:unknown};
  return value.name==="AbortError"||
    typeof value.message==="string"&&/^Abort due to cancellation of share\.?$/i.test(value.message.trim());
}

export function invitationImage(dataUrl:string):File {
  const match=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if(!match)throw Error("QR画像を作成できませんでした");
  const bytes=Uint8Array.from(atob(match[1]),char=>char.charCodeAt(0));
  return new File([bytes],"ぽす-招待QR.png",{type:"image/png"});
}

/** The service deliberately uses one response for expired, consumed, revoked
 * and unknown invitations. Explain all possibilities without claiming which
 * occurred, and never reflect a server-provided secret or request payload. */
export function invitationError(error:unknown,joining=false):string {
  const message=error instanceof Error?error.message:"";
  if(/招待.*(?:無効|期限|使用|取消)|期限切れ|再発行/.test(message))
    return "招待が無効です。期限切れ・使用済み・取消済みの場合は再発行を依頼してください。";
  if(/ログイン|認証|再招待/.test(message))return "ログイン状態を確認し、必要に応じて再招待を依頼してください。";
  if(/名前|表示名|同名/.test(message))return "表示名を確認してください。同じ店舗で使用されている名前は使えません。";
  if(/通信|接続|ネットワーク/.test(message))return joining?"参加を確認できませんでした。通信を確認して、参加できていない場合は再招待を依頼してください。":"通信状況を確認して、もう一度招待を確認してください。";
  return joining?"店舗に参加できませんでした。招待の有効期限・利用状況・表示名を確認してください。":"招待を確認できませんでした。招待コードを確認し、期限切れの場合は再発行を依頼してください。";
}
