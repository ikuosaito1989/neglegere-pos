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
node --test native/ota/policy.test.mjs native/ota/solo-publish.test.mjs native/ci-policy.test.mjs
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
4. 一人運用（公開・非公開リポジトリ共通）。GitHub Actions は配信候補の生成・検証だけを行う。署名秘密鍵とR2資格情報は GitHub に登録しない。既存の `pos-native-ota` 保護環境は未使用のまま（秘密情報不要）。ワークフローが公開先を書き換えることはない。
5. 配信に使用する Mac 等の管理端末に Node 24、Git、GitHub CLI、AWS CLI v2、unzip を用意する。GitHub CLI は本人のアカウントで認証。R2専用バケットのみの Object Read & Write 資格情報を `aws configure --profile pos-native-ota` でローカルの資格情報ストアに設定する。キーをチャット・シェル履歴・ソース・Actionsログに出さない。環境変数 `POS_OTA_R2_ENDPOINT` には管理画面のS3 API（末尾のバケットパスなし）を設定する。秘密鍵はリポジトリ外の所有者専用ファイル（0600）で保管、別途安全なバックアップを取る。R2の権限・有効期限は配信前に再確認する。

## 配信・停止・復帰

- Native OTA Candidate を main で手動実行。channel は上記の互換ハッシュ。publish は同一SHAの Deploy POS 成功とネイティブテスト成功が条件。Actions が作る `native-ota-candidate` は署名されていない候補であり、公開されない。完了した Run ID を取得する（URL末尾の数字）。
- 管理端末の**専用、変更のない最新mainチェックアウト**から、初回ビルドに同梱したSHA・候補Run ID・リポジトリ外の秘密鍵のパスを指定する。なお stop では鍵を使わないため `-` を指定できる。

  ```sh
  node native/ota/solo-publish.mjs RUN_ID INSTALLED_BINARY_SHA /path/to/private-key.pem
  ```

  ツールは、同一リポジトリ・main・正常完了・初回試行・正確なアーティファクトSHA256・更新ZIPのSHA256・互換性・本番CIを確認する。候補のコミット、ハッシュ、対象端末、配信率と差分を確認し、実機試験結果と全差分の承認後に、本人が表示された確認文字列を端末で入力する。先にZIPを署名してアップロード・照合し、署名済み最新情報を最後に置く。公開URLの応答と no-store を照合する。**署名・書込み資格情報を持つのは管理端末だけ**であり、GitHub が非公開になっても環境の必須レビュアー機能に依存しない。署名検証・公開条件は従来通り。GitHubには候補生成を行うだけの権限しか与えない。

- まず1%、確認後に同じ版で10%、100%と上げる。昇率ごとに新しいRun IDを使用する。端末内の抽選値は外部に送らない。ZIPと配信情報を別々に RSA-SHA256 で署名し、配信情報は7日間有効。連番に workflow run number を使い、既存の署名済みポインターより新しい候補だけを許可する。ワークフローを作り直す際は世代も変更する。同じ管理端末での並行配信はロックで拒否する。別端末での配信は行わない。異常終了でロックが残った場合は動作中でないことを確認してから解除する。
- stop と builtin も同じ候補生成と本人確認を行う。stop は対象の latest.json だけを削除。緊急時は R2 から同じファイルを直接削除可能。既に予約・適用した版には効かない。builtin は同じ鍵で全端末向けの同梱版復帰を署名する。適用にはオンラインでの安全な確認と次回起動が必要。オフライン端末への即時取り消しはできない。秘密鍵流出時は配信遮断、鍵とアプリを交換する。
- 起動時に一度確認。通信不能、未同期データ、入力、カート、同期などで見送ったら再起動時に再確認する。取得後にも再判定。予約後に始めた取引については次の起動時にJSで切替前の再判定はできないため、互換性のある変更に限る。手動 reload は行わない。POS の初期画面を検出すると ready。更新版で30秒以内に ready が来なければプラグインが同梱版に戻し、失敗IDをブロックする。タイマー前のプロセス強制終了や ready 後の障害は検出保証外。

## 公開前の端末試験

iPhone実機・Android実機またはエミュレーターで native/README.md の手順に沿って開発用ビルドを起動。テスト専用APIと合成データのみ。プラットフォーム・OS・実機/仮想・旧新版・結果を記録する。

1. 店舗A/Bに異なる商品を登録。Aで会計し在庫・売上・履歴を記録。カート、入力中、共有の未送信取引ありで取得が見送られることを確認。同期は応答消失後も同一UUIDで一度だけ。BにAの明細がないことを確認。
2. 無操作で配信を取得し、予約後にもカートを作る。終了し機内モードで起動。更新表示とカート、商品の在庫・売上、店舗分離、未同期分を再確認。PWAのデータは独立。
3. 取得中断、容量不足、改ざん、旧連番、別世代を試す。起動できない検証専用ZIPで同梱版復帰と再試行抑止を確認。stop、builtin も試す。失敗時に端末データを削除しない。
