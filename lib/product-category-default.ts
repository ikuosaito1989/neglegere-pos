import {normalizeSearchText} from "./product-search";

/** The same sixteen public defaults already offered in the product form. */
export const defaultProductCategories = ["食品","飲料","衣類","アクセサリー","雑貨","本・CD","おもちゃ","ハンドメイド","美容・コスメ","スポーツ・アウトドア","花・植物","バッグ・財布","キャラクターグッズ","家電・電子機器","家具・インテリア","文房具"] as const;
export type DefaultProductCategory = (typeof defaultProductCategories)[number];

// These are explicit product-type words, not generic category labels or fuzzy
// embeddings. Ambiguous words are either exact-only or omitted. Product names
// and brands are processed locally; no store contents, network, download or AI.
const terms: Record<DefaultProductCategory,readonly string[]> = {
  "食品":["お弁当","弁当","おにぎり","サンドイッチ","食パン","メロンパン","ロールパン","クロワッサン","クッキー","ビスケット","チョコレート","グミ","ケーキ","ドーナツ","プリン","ゼリー","せんべい","おかき","ポテトチップス","スナック菓子","うどん","ラーメン","焼きそば","ハンバーガー","お好み焼き","たこ焼き","カレー","冷凍食品","レトルト食品","ジャム","バター","チーズ","ヨーグルト","cookie","cookies","biscuits","chocolate"],
  "飲料":["コーラ","サイダー","炭酸飲料","ジュース","コーヒー","珈琲","カフェラテ","紅茶","緑茶","麦茶","ウーロン茶","ミネラルウォーター","天然水","飲料水","スポーツドリンク","エナジードリンク","牛乳","豆乳","スムージー","ビール","発泡酒","ワイン","焼酎","日本酒","チューハイ","ハイボール","ジンジャエール","ジンジャーエール","カルピス","ポカリスエット","ポカリスウェット","アクエリアス","coca-cola","coca cola","cola","coffee","juice","ginger ale","pocari sweat"],
  "衣類":["Tシャツ","ポロシャツ","シャツ","スカート","ズボン","パンツ","靴下","ソックス","セーター","パーカー","ジャケット","帽子","マフラー","スカーフ","半袖ワンピース","ワンピースドレス","ニット手袋","t-shirt","socks"],
  "アクセサリー":["ピアス","イヤリング","ネックレス","ブレスレット","指輪","ヘアゴム","ヘアピン","バレッタ","ペンダント","ブローチ","アンクレット","earrings","necklace","bracelet"],
  "雑貨":["ティッシュ","タオル","マグカップ","コーヒーカップ","ワイングラス","茶碗","お皿","カトラリー","キーホルダー","ハンカチ","紙袋","弁当箱","歯ブラシ","食器用洗剤","洗濯洗剤","電池","折りたたみ傘","空き缶","keychain"],
  "本・CD":["書籍","文庫本","単行本","漫画","マンガ","雑誌","同人誌","絵本","参考書","問題集","図鑑","写真集","音楽CD","CDアルバム","CDシングル"],
  "おもちゃ":["おもちゃ","玩具","ぬいぐるみ","フィギュア","ミニカー","プラモデル","積み木","レゴブロック","ボードゲーム","カードゲーム","トランプ","パズル","ゲームソフト","ゲーム機","任天堂スイッチ","ニンテンドースイッチ","nintendo switch","ラジコン","スライム玩具"],
  "ハンドメイド":["ハンドメイド","手作り作品","手作り雑貨","手芸作品"],
  "美容・コスメ":["化粧水","乳液","美容液","口紅","リップクリーム","ファンデーション","アイシャドウ","マスカラ","アイライナー","マニキュア","ネイルカラー","日焼け止め","クレンジング","洗顔料","シャンプー","コンディショナー","トリートメント","ハンドクリーム","香水","ボディクリーム","コスメ","lipstick"],
  "スポーツ・アウトドア":["サッカーボール","バスケットボール","バレーボール","テニスボール","テニスラケット","バドミントンラケット","ゴルフクラブ","ゴルフボール","ダンベル","ヨガマット","トレーニング器具","テント","タープ","寝袋","シュラフ","焚き火台","キャンプ用品","アウトドア用品"],
  "花・植物":["観葉植物","多肉植物","サボテン","鉢植え","苗木","花束","切り花","生花","ドライフラワー","チューリップ","カーネーション","胡蝶蘭","ポトス","モンステラ","パキラ","植木"],
  "バッグ・財布":["財布","小銭入れ","カードケース","パスケース","バッグ","鞄","リュック","バックパック","ポーチ","wallet","handbag","backpack"],
  "キャラクターグッズ":["キャラクター缶バッジ","キャラクターステッカー","キャラクターマスコット","アニメアクリルスタンド","アニメ缶バッジ","キャラ缶バッジ","アクリルスタンド","アクスタ"],
  "家電・電子機器":["スマートフォン","スマホケース","充電器","モバイルバッテリー","イヤホン","ヘッドホン","ヘッドセット","電子レンジ","冷蔵庫","洗濯機","掃除機","ドライヤー","パソコン","ノートPC","タブレット端末","モニター","デジタルカメラ","USBケーブル","HDMIケーブル","電源アダプター"],
  "家具・インテリア":["家具","椅子","チェア","テーブル","ソファ","ベッド","本棚","収納棚","チェスト","カーテン","クッション","じゅうたん","照明器具","インテリア雑貨","置時計","掛け時計","フォトフレーム","花瓶"],
  "文房具":["ボールペン","シャープペン","鉛筆","消しゴム","付箋","定規","はさみ","ハサミ","リングノート","マスキングテープ","文房具","文具","クリアファイル","筆箱","ペンケース","ステープラー","ホッチキス","stationery"],

};
const exact:Partial<Record<DefaultProductCategory,readonly string[]>>={
  "食品":["パン","ごはん","ご飯","米","ポテト","チョコ","お菓子"],
  "飲料":["水","お水","お茶","茶","なっちゃん","ポカリ","ポカリスウェット"],
  "衣類":["服","靴","コート","手袋"],
  "アクセサリー":["リング"],
  "雑貨":["傘","皿","カップ"],
  "文房具":["ノート","ペン"],
  "家電・電子機器":["スマホ","カメラ","テレビ"],
  "家具・インテリア":["机","ラグ"],
  "本・CD":["CD","DVD","本"],
  "おもちゃ":["ゲーム","ブロック","スライム"],
  "スポーツ・アウトドア":["ラケット"],
  "花・植物":["バラ","花","苗"],
};
const rules=defaultProductCategories.map(category=>({category,terms:terms[category].map(normalizeSearchText),exact:(exact[category]??[]).map(normalizeSearchText)}));
// Example: cola-FLAVORED gummy is food, not a beverage; shirt with a cola
// pattern remains clothing. Avoid interpreting an accessory/holder as its
// intended product. Unclear combinations are deliberately not guessed.
const descriptive=/^(?:味|風味|柄|模様|色|型|風|用|風景|もちーふ|もと|けーす|かばー|ほるだー|すたんど|ぱーつ|ぐらす|かっぷ|じょっき|みきさー|めーかー|ふぃるたー|すぷーん|缶(?:きーほるだー|けーす))/u;
const specialAfter:Record<string,RegExp>={
  "こーら":/^る/u,"ぷりん":/^(?:たー|せす)/u,"こーひー":/^(?:豆|まめ|みる)/u,"珈琲":/^(?:豆|まめ|みる)/u,"紅茶":/^(?:葉|茶葉)/u,
  "お弁当":/^(?:箱|ばこ)/u,"弁当":/^(?:箱|ばこ)/u,
  "ふぃぎゅあ":/^すけーと/u,"牛乳":/^(?:石鹸|せっけん)/u,
};
function hasTerm(name:string,raw:string){
  const ascii=/^[a-z0-9 -]+$/.test(raw);
  const haystack=ascii?name:name.replace(/\s/g,"");
  const term=ascii?raw:raw.replace(/\s/g,"");
  for(let from=0;;){
    const at=haystack.indexOf(term,from);if(at<0)return false;from=at+term.length;
    const previous=haystack[at-1]??"",after=haystack.slice(from).trimStart();
    if(ascii&&(/[a-z0-9]/.test(previous)||/^[a-z0-9]/.test(haystack.slice(from))))continue;
    if(descriptive.test(after)||specialAfter[term]?.test(after))continue;
    return true;
  }
}

/** High-confidence rule-only suggestion. Never classify partial/unknown names. */
export function classifyProductName(value:string):DefaultProductCategory|undefined{
  const name=normalizeSearchText(value);if(!name||!/[\p{L}]/u.test(name))return;
  const matched=new Set<DefaultProductCategory>();
  for(const {category,terms,exact} of rules){
    if(exact.includes(name)||terms.some(term=>hasTerm(name,term)))matched.add(category);
  }
  // Specific brand forms only. "なっちゃんの作品" is not the drink.
  const compact=name.replace(/\s/g,"");
  if(/^なっちゃん(?:[（(]?(?:おれんじ|りんご|ぶどう|みかん|果汁)|[0-9]+(?:ml|l))/u.test(compact)||/^ぽかり[0-9]+(?:ml|l)/u.test(compact))matched.add("飲料");
  // A craft descriptor should not override a concrete product type (e.g.
  // homemade food or a handmade earring). Multiple unrelated types abstain.
  if(matched.size>1)matched.delete("ハンドメイド");
  return matched.size===1?matched.values().next().value:undefined;
}

/** A bare, known character/work title or an unspecified character good is
 * not a product type. Offer plausible alternatives even without the model,
 * never a selected value. Concrete product words still take precedence. */
const characterTitles = ["星のカービィ","カービィ","ポケットモンスター","ポケモン","スーパーマリオ","マリオ","ドラえもん","アンパンマン","あつまれどうぶつの森","どうぶつの森","すみっコぐらし","ドラゴンクエスト","スプラトゥーン","キャラクターグッズ","キャラクター商品","アニメグッズ"].map(normalizeSearchText);
export function productNameCategoryChoices(value:string):DefaultProductCategory[]{
  const name=normalizeSearchText(value);
  if(classifyProductName(name))return [];
  return characterTitles.includes(name)?["キャラクターグッズ","おもちゃ","本・CD"]:[];
}

export function categoryKey(value:string){return value.normalize("NFKC").trim().toLocaleLowerCase("ja");}
// Known equivalences and deliberately bounded subtypes. A store's existing
// "ドリンク" should be reused, not create a new "飲料". Do not guess that
// an unrelated custom category (e.g. "夏祭り") means a particular product type.
const aliases:Record<DefaultProductCategory,readonly string[]>={
  "食品":["食料品","食べ物","フード"],"飲料":["ドリンク","飲み物","飲みもの","飲料品"],
  "衣類":["衣服","服","衣料品","アパレル"],"アクセサリー":["アクセ","装飾品"],
  "雑貨":["生活雑貨","雑貨類"],"本・CD":["書籍・音楽","本・音楽"],"おもちゃ":["玩具","トイ","ゲーム・玩具"],
  "ハンドメイド":["手作り品","手作り作品"],"美容・コスメ":["化粧品","コスメ","美容用品"],
  "スポーツ・アウトドア":["スポーツ用品・アウトドア"],"花・植物":["園芸","植物","花卉"],
  "バッグ・財布":["バッグ","財布","鞄","かばん","バッグ・小物","革小物"],
  "キャラクターグッズ":["キャラグッズ","キャラクター商品","アニメグッズ","キャラクター用品"],
  "家電・電子機器":["家電","電子機器","電化製品","デジタル機器","家電製品"],
  "家具・インテリア":["家具","インテリア","インテリア用品"],
  "文房具":["文具","文具類","ステーショナリー"],
};
function subtypeAliases(name:string,category:DefaultProductCategory):readonly string[]{
  const value=normalizeSearchText(name);
  const has=(words:readonly string[])=>words.some(word=>hasTerm(value,normalizeSearchText(word)));
  if(category==="食品"&&has(["クッキー","ビスケット","チョコレート","グミ","ケーキ","ドーナツ","プリン","ゼリー","せんべい","おかき","ポテトチップス","スナック菓子","cookie","cookies","biscuits"]))return ["お菓子","菓子","スイーツ"];
  if(category==="バッグ・財布"&&has(["財布","小銭入れ"]))return ["財布","財布・小物","革小物"];
  if(category==="文房具"&&has(["ボールペン","シャープペン","鉛筆","消しゴム","付箋","定規","リングノート","文房具"]))return ["文房具","文具"];
  if(category==="本・CD"&&has(["書籍","文庫本","単行本","漫画","マンガ","雑誌","同人誌","絵本","参考書","問題集","図鑑","写真集"]))return ["書籍","本"];
  if(category==="本・CD"&&has(["音楽CD","CDアルバム","CDシングル"]))return ["CD","音楽CD"];
  if(category==="おもちゃ"&&has(["ゲームソフト","ゲーム機","任天堂スイッチ","ニンテンドースイッチ","nintendo switch","ボードゲーム","カードゲーム"]))return ["ゲーム"];
  if(category==="おもちゃ"&&productNameCategoryChoices(name).includes("おもちゃ"))return ["ゲーム"];
  if(category==="スポーツ・アウトドア"&&has(["テント","タープ","寝袋","シュラフ","焚き火台","キャンプ用品","アウトドア用品"]))return ["アウトドア用品","キャンプ用品"];
  if(category==="スポーツ・アウトドア"&&has(["ゴルフクラブ","ゴルフボール","ダンベル","ヨガマット","テニスラケット","サッカーボール"]))return ["スポーツ用品"];
  return [];
}
/** Prefer a precise already-used category, then the equivalent existing
 * standard label. Existing categories from elsewhere are never consulted. */
export function suggestedProductCategory(name:string,existing:readonly string[],trusted?:DefaultProductCategory){
  const category=trusted??classifyProductName(name);if(!category)return "";
  for(const option of [...subtypeAliases(name,category),category,...aliases[category]]){
    if(existing.includes(option))return option;
    const matches=[...new Set(existing.filter(x=>categoryKey(x)===categoryKey(option)))];
    if(matches.length===1)return matches[0];
  }
  return category;
}
