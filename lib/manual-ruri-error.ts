// These codes are safe to show to the user: no URL, query, token, stack,
// store information or raw platform exception is included.
export type RuriFailure = "storage"|"download"|"runtime"|"integrity"|"worker"|"initialization"|"timeout"|"offline-cache"|"closed";
const messages:Record<RuriFailure,string>={
 storage:"端末にデータを保存できません。空き容量をご確認ください。（R11）",
 download:"モデルの取得に失敗しました。通信状況をご確認ください。（R12）",
 runtime:"同梱の実行ファイルを読み込めません。アプリを更新してください。（R13）",
 integrity:"取得したファイルを検証できませんでした。再試行してください。（R14）",
 worker:"端末内の検索処理を開始できませんでした。アプリを再起動してください。（R15）",
 initialization:"端末内のAIを初期化できませんでした。アプリを再起動してください。（R16）",
 timeout:"準備に時間がかかっています。再試行してください。（R17）",
 "offline-cache":"準備済みデータが見つからないか壊れています。もう一度準備してください。（R18）",
 closed:"処理が中断されました。",
};
export class RuriError extends Error{
 constructor(readonly reason:RuriFailure){super(reason);this.name="RuriError";}
}
export function ruriFailure(value:unknown):RuriFailure{
 return typeof value==="string"&&Object.prototype.hasOwnProperty.call(messages,value)?value as RuriFailure:"initialization";
}
export function ruriErrorMessage(error:unknown){
 return messages[error instanceof RuriError?error.reason:"initialization"];
}
