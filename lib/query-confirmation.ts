// Only standalone affirmative/negative replies count as confirmation. New
// questions and corrections must be interpreted normally, never execute a stale plan.
export function confirmationReply(text: string): "yes" | "no" | undefined {
  const normalized = text.normalize("NFKC").trim().replace(/[。.!！]+$/g, "").trim();
  if (/^(?:はい|そう|そうです|そうだよ|その通り|そのとおり|その通りです|そのとおりです|うん|お願い|お願いします|それで|それでお願い|それでお願いします|OK|ok|オーケー|合ってる|合っています)$/.test(normalized)) return "yes";
  if (/^(?:いいえ|違う|違います|ちがう|ちがいます|いや|やめて|キャンセル)$/.test(normalized)) return "no";
}

export const confirmationExpired = "確認の有効期限が切れました。元の質問をもう一度送ってください。";
export const confirmationDeclined = "了解しました。知りたい内容をもう少し詳しく教えてください。";
export const confirmationPrefix = "確認させてください。";
