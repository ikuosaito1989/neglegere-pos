# アプリ内の配信テスト（#359）

既定は無効。通常の `npm --prefix native run sync` では LiveUpdate を登録せず、更新先への通信もない。Web、PWA、Service Worker、Deploy POS は独立している。公開マニュアル上の操作変更はない。初回導入、鍵交換、ネイティブ変更には新しいアプリのインストールが必要。Personal Team の署名期限は延長できない。

## 配信判断

- [Apple 2.5.2](https://developer.apple.com/app-store/review/guidelines/#software-requirements) はダウンロードしたコードによる機能追加・変更を制限する。[Google Play](https://support.google.com/googleplay/android-developer/answer/9888379) には WebView の解釈コードに関する例外があるが、自己更新の包括許可ではない。ストア提出前と各配信前に再確認し、不明なら通常更新にする。審査通過は未確認。
- 候補は既存画面の文言・表示不具合などに絞る。権限、プラグイン、ネイティブ、WASM、決済、認証、共有、API、永続化、DB移行、業務仕様の変更は不可。承認者が**端末に同梱したコミットからの全差分**を確認する。compat は主要ファイルのハッシュで、全ての意味的な互換性は判定できない。外部APIなどの契約変更は config.mjs の epoch も上げる。新バイナリでは必ず両OSのビルド番号を上げ、旧キャッシュが使われないことを確認する。
- [Capawesome Live Update](https://capawesome.io/plugins/live-update/) 8.10.0（MIT、同梱時は LICENSE を保持）のセルフホスト機能を使う。Cloud の appId は設定しない。更新ZIPは公開アセットのみ。顧客情報、署名秘密鍵、環境変数、APIトークンは入れない。

## ローカル再現

Node 24、zip、Chromium。**使い捨てのクローン**でルートから実行する。最後のスクリプトはそのコピーの Capacitor 設定と生成プロジェクトを一時公開鍵で書き換える。秘密鍵はメモリ内のみ。実機への配布には使わない。

```sh
npm ci
npm ci --prefix native
npx playwright install chromium
npm --prefix native run check
node --test native/ota/policy.test.mjs native/ci-policy.test.mjs
npm --prefix native run sync
npm --prefix native test
OTA_DISPOSABLE_CHECKOUT=yes node native/ota/smoke.mjs
```

最後の試験は生成した POS を Chromium で起動し署名付き情報を返す。OSのダウンロードと予約は模擬。実際の証明書、ZIP展開、アプリ再起動、自動復帰は次の実機試験で確認する。

## 有効化の準備（未実施）

1. テスト専用の署名鍵を安全な場所で用意する。smoke.mjs の includePlugins と plugins.LiveUpdate を参考に RSA 2048 の SPKI PEM **公開鍵のみ**設定し、専用配信先を config.mjs で確認する。sync して生成差分をレビュー。端末用ビルドのコミットと次の値を記録する。
   `node --input-type=module -e 'import {settings} from "./native/ota/config.mjs"; console.log(settings().compat)'`
2. R2 Standard の専用バケットと HTTPS カスタムドメイン pos-updates.neglegere.com を用意する。公開読み取り専用で一覧禁止。CORS は GET、許可元は capacitor://pos.neglegere.invalid と https://pos.neglegere.invalid の完全一致。リダイレクトなし。latest.json は CDN キャッシュも無効。書き込みは専用バケット限定の資格情報で行う。静的ファイルだけなので Worker は不要。
3. [R2料金](https://developers.cloudflare.com/r2/pricing/) の Standard 無料枠は月10 GB-month、Class A 100万回、Class B 1,000万回。約7.9 MB × 10版保持で約79 MB、1,000端末が毎日3回確認、月4回更新なら約94,000 GET、ZIP転送約32 GB/月。R2直接の外向き転送は無料。アカウント合算、Actionsやドメイン、超過料金に注意。契約・課金設定は別途判断する。
4. GitHub Environment pos-native-ota は main 限定、必須レビュー、自己承認禁止。利用できない場合は有効化しない。Environment secrets に OTA_SIGNING_KEY（PEM）、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY、variables に R2_ENDPOINT（https://アカウントID.r2.cloudflarestorage.com）、R2_BUCKET を設定。設定完了後だけリポジトリ変数 POS_OTA_ENABLED=true。自動配信は行わない。

## 配信・停止・復帰

- Native OTA を main で手動実行。channel は上記の互換ハッシュ。publish は同一SHAの Deploy POS 成功が条件。公開前に生成ZIP・差分・端末試験結果を確認して承認。まず1%、確認後に同じ版で10%、100%と上げる。端末内の抽選値は外部に送らない。ZIPと配信情報を別々に RSA-SHA256 で署名し、ZIPから先に配置。配信情報は7日間有効。再発行は新規実行で行う。連番に workflow run number を使うのでワークフローを作り直す際は世代も変更する。
- stop は対象の latest.json だけを削除。緊急時は R2 から同じファイルを直接削除可能。既に予約・適用した版には効かない。builtin は同じ鍵で全端末向けの同梱版復帰を署名する。適用にはオンラインでの安全な確認と次回起動が必要。オフライン端末への即時取り消しはできない。秘密鍵流出時は配信遮断、鍵とアプリを交換する。
- 起動時に一度確認。通信不能、未同期データ、入力、カート、同期などで見送ったら再起動時に再確認する。取得後にも再判定。予約後に始めた取引については次の起動時にJSで切替前の再判定はできないため、互換性のある変更に限る。手動 reload は行わない。POS の初期画面を検出すると ready。更新版で30秒以内に ready が来なければプラグインが同梱版に戻し、失敗IDをブロックする。タイマー前のプロセス強制終了や ready 後の障害は検出保証外。

## 公開前の端末試験

iPhone実機・Android実機またはエミュレーターで native/README.md の手順に沿って開発用ビルドを起動。テスト専用APIと合成データのみ。プラットフォーム・OS・実機/仮想・旧新版・結果を記録する。

1. 店舗A/Bに異なる商品を登録。Aで会計し在庫・売上・履歴を記録。カート、入力中、共有の未送信取引ありで取得が見送られることを確認。同期は応答消失後も同一UUIDで一度だけ。BにAの明細がないことを確認。
2. 無操作で配信を取得し、予約後にもカートを作る。終了し機内モードで起動。更新表示とカート、商品の在庫・売上、店舗分離、未同期分を再確認。PWAのデータは独立。
3. 取得中断、容量不足、改ざん、旧連番、別世代を試す。起動できない検証専用ZIPで同梱版復帰と再試行抑止を確認。stop、builtin も試す。失敗時に端末データを削除しない。
