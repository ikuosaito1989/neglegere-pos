// Optional reproducible build-time fixture: only public fixed category examples.
// Use the same pinned Ruri model as the publicly distributed offline AI.
import fs from "node:fs/promises";
import {createHash} from "node:crypto";
import * as ort from "onnxruntime-web/wasm";
import {Tokenizer} from "@huggingface/tokenizers";
const revision="1b41a27f31213fc55a9c4653c067770e39406408";
const modelRoot=`https://huggingface.co/onnx-community/ruri-v3-30m-ONNX/resolve/${revision}/onnx/model_int8.onnx`;
const base="https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/";
async function data(name,url,sha){const bytes=process.env.RURI_MODEL_DIR?await fs.readFile(process.env.RURI_MODEL_DIR+"/"+name):await (async()=>{const r=await fetch(url);if(!r.ok)throw Error("model download "+r.status);return Buffer.from(await r.arrayBuffer());})();if(createHash("sha256").update(bytes).digest("hex")!==sha)throw Error("model checksum "+name);return bytes;}
const model=await data("model.onnx",modelRoot,"bd07545fa4eb8e7765939536944da1138a7e61441d81633adfa1faf218df6bb1");
const tokenizer=new Tokenizer(JSON.parse(await data("tokenizer.json",base+"tokenizer.json","0a94ac9a0a02c067bdef25b72ae9f4ee33f48f552e55988d444f6d25eeb1d062")),JSON.parse(await data("tokenizer_config.json",base+"tokenizer_config.json","34004511993472f15c7202074284c57788c161fb6567de164b8e0c0266f155e4")));
ort.env.wasm.numThreads=1;const session=await ort.InferenceSession.create(new Uint8Array(model),{executionProviders:["wasm"],graphOptimizationLevel:"all"});
const catalog=[["食品","お弁当 お菓子 クッキー パン 菓子 食べ物 料理"],["飲料","ジュース コーラ 茶 コーヒー 水 牛乳 飲み物 炭酸飲料 スポーツドリンク"],["衣類","服 Tシャツ 靴下 ズボン 上着"],["アクセサリー","ピアス 指輪 ネックレス イヤリング"],["雑貨","日用品 小物 タオル 食器 キーホルダー 歯ブラシ ティッシュ"],["本・CD","書籍 文庫本 漫画 雑誌 音楽CD"],["おもちゃ","玩具 ゲーム ぬいぐるみ フィギュア"],["ハンドメイド","手作り作品 手芸 ハンドメイド"],["美容・コスメ","化粧品 化粧水 美容液 口紅 ケア用品"],["スポーツ・アウトドア","運動 スポーツ用品 キャンプ用品 テント"],["花・植物","花 草木 観葉植物 鉢植え 花束"],["バッグ・財布","かばん バッグ 財布 長財布 小銭入れ リュック トートバッグ ポーチ"],["キャラクターグッズ","キャラクター キャラ アニメグッズ マスコット アクリルスタンド アクスタ 缶バッジ ステッカー"],["家電・電子機器","スマートフォン スマホ パソコン 家電 電子機器 充電器 イヤホン 冷蔵庫 電子レンジ"],["家具・インテリア","家具 インテリア 椅子 テーブル ソファ ベッド カーテン 照明 収納"],["文房具","文房具 文具 ボールペン 鉛筆 消しゴム ノート 付箋 定規 ハサミ"]];
async function embed(text){const e=tokenizer.encode("検索文書: "+text),ids=e.ids.slice(0,512),mask=e.attention_mask.slice(0,512),shape=[1,ids.length];const {last_hidden_state}=await session.run({input_ids:new ort.Tensor("int64",BigInt64Array.from(ids.map(BigInt)),shape),attention_mask:new ort.Tensor("int64",BigInt64Array.from(mask.map(BigInt)),shape)});const v=new Float64Array(256);for(let i=0;i<ids.length;i++)if(mask[i])for(let j=0;j<256;j++)v[j]+=last_hidden_state.data[i*256+j];const norm=Math.hypot(...v);return Array.from(v,x=>Number((x/norm).toFixed(6)));}
const rows=[];for(const [category,example] of catalog)rows.push({category,vector:await embed(category+" "+example)});
await fs.writeFile("lib/product-category-vectors.json",JSON.stringify({revision,rows})+"\n");await session.release();
