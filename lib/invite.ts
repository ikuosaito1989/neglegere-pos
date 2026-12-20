export function invitationMessage(stores: string[], code: string) {
  return `【ぽす｜店舗への招待】

${stores.join("、")}に招待されました。

招待コード：${code}
有効期限：発行から30分（1回限り）

普段お使いのアプリ版またはWeb版の「ぽす」を開き、設定画面の「店舗に参加する」から招待コードを入力してください。

参加方法はこちら
https://pos.neglegere.com/invite`;
}
