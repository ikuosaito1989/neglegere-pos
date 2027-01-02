# ぽす iOS / Android 検証版

このブランチはストア配布前の開発用です。実在の店舗・本番アカウントで試さないでください。

## 実行

Node 24 でリポジトリ直下から実行します。

```sh
npm ci
npm ci --prefix native
npm --prefix native run check
npm --prefix native run sync
npx playwright install chromium
npm --prefix native test
```

- Android は JDK 21、SDK 36、Android Studio を用意し、`cd native/android && ./gradlew assembleDebug`。エミュレータまたは検証機で `./gradlew installDebug`、`adb shell am start -n com.neglegere.pos/.MainActivity`。Android Studio はルートから `npm --prefix native run android`。
- iOS は Mac と Xcode 26 系で Swift Packages を解決し、ルートから `npm --prefix native run ios`。App スキームと対象 Simulator を選び Run。コマンドでは `cd native/ios/App && xcodebuild -project App.xcodeproj -scheme App -configuration Debug -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build`。実機だけは開発用 Team と署名を設定します。
- 変更のたびに sync してから再ビルドします。Web の依存はルート、Capacitor 8 とプラグインは native 内で別々に固定しています。アイコンの再生成はルートで `node native/icons.mjs`。

## 構成

Next の standalone、動的 API、Web の GA4・LP・更新処理は従来どおりです。専用の esbuild エントリが app/page.tsx、LogoutGate、確認画面、共通 CSS・テーマ・タッチ処理を読み込みます。Next 固有の画像・リンク・遅延読込だけを置換し、Web 専用モジュールを除外します。辞書・読取 Worker と WASM は Web の build.mjs を再利用します。決済 QR の見本画像だけは共用します。リモート URL 起動や Service Worker 登録はありません。

標準 WebView のカメラ・ライト・画像選択・Web Audio と既存の読み取り処理を利用します。ファイルはアプリの一時領域から OS 共有シートへ渡します。保存や印刷は対応する OS アクションを選択し、Android で印刷先がない場合は PDF ビューアから印刷してください。共有のキャンセルで業務操作を再実行しません。受取アプリの遅延読込に備え、1日を過ぎた一時出力だけを次回起動時に整理します。外部決済端末と専用プリンターは対象外です。

## 認証とデータ

関連 API の変更が必要です。Web のフォームと Cookie の認証を維持し、アプリは外部ブラウザの承認と端末の検証値を組み合わせます。検証値は実行中のメモリのみで5分有効です。OS がプロセスを終了した場合は再度ログインしてください。固定 URI の応答単独ではセッションを取得できません。認証情報は Keychain / Android Keystore を利用したストレージに保存し、既存の店舗・役割・同期版の照合には端末内のランダムな識別子を使います。店舗の /api/pos と AI の /api/pos/help を個別に許可します。Googleで管理者ログイン済みなら、その端末の既存セッションでクラウドAIも利用します。毎回サーバーが有効な管理者本人・Googleアカウントと選択店舗の認可を照合し、失効時はアカウント管理で再ログインします。招待スタッフ・未ログイン利用者は「GoogleでクラウドAIにログイン」で外部ブラウザ認証し、検証値とAI専用チケットをメモリだけに保持します（最長1時間、アプリの再起動や店舗アカウント変更で再認証）。共有店舗では店舗セッションと権限の確認も継続します。アカウント管理には本人の登録済みメールアドレス・表示名・ログイン方法・権限を表示し、招待スタッフに管理者情報は返しません。新しい業務列や AI が参照するテーブルの追加はありません。

Web・Safari・ホーム画面版とアプリのデータは別です。端末内店舗は移行元で「設定」→「バックアップ」→「全データを保存」を選び、JSON を安全に移します。移行先も先に保存し、「ファイルから復元」で置換対象を確認してから実行します。受領サイン画像を含むためファイルは厳重に管理し、商品・在庫・売上の一致を確認するまで移行元を残してください。共有店舗はバックアップに含まれません。移行元で未同期・保留・保存結果不明を解消後、管理者は同じアカウントでログインし、スタッフは招待コードまたは QR を使って参加します。初回同期はオンラインで完了させます。アンインストールやデータ消去は復元手順ではありません。オリジンとアプリ ID の変更も保存領域を分離するため注意してください。

## CI の実行方法

- Draft PR では Web・native の型などの軽量確認のみ。Ready for review のイベントで正式の Linux native 同梱テストと Android Debug ビルド・単体・仮想端末起動を実行します。同じ PR の旧実行はキャンセルします。必須チェックは正式の `verify`、`bundle`、`platform (ubuntu-latest)` とし、Draftの結果を正式検証として使いません。
- macOS runner は PR や通常 push では一切起動しません。GitHub Actions の `POS native` → `Run workflow` → 対象ブランチを選択 → `platform: ios`（両機種なら `all`）で手動起動できます。GitHub の手動トリガーは workflow が default branch に置かれてから利用できるため、#348 が未マージの間は Mac の Xcode で上記手順を利用してください。
- iOS 固有コード、Capacitor設定/依存関係、iOSに影響のある共通コード変更で必要な時、およびストア公開前の確定コミットで、手動 iOS ビルド・Simulator起動・実機の回帰を確認し記録します。通常PRで iOS の検証が省略されたことを、iOS の動作確認済みとは扱いません。

## 公開前チェック

- 機内モードの初回起動、端末内会計、強制終了・再起動・アップデート後の Dexie 永続性、Web からの復元、共有店舗のオフライン期限・再送・権限変更・ログアウトをステージングで確認します。
- SE2、幅320、Android 小画面で明暗・安全領域・キーボード・戻る・連続描画・バックグラウンド復帰、カメラ拒否・許可・ライト・写真・音、PDF/CSV/JPEG 共有・保存・印刷を確認します。
- 実端末の Origin、Custom Tab / Safari からの復帰、カスタム URL スキーム競合と署名済みリンクへの移行、保護ストレージの再インストール時挙動を審査前に確認します。クラウド AI の実機検証、外部画像編集、追加のネイティブ計測・ATT、プライバシー申告は別途検討します。ストア登録・署名・本番公開は行いません。

## 検証記録（2026-12-31）

- [Web CI](https://github.com/ikuosaito1989/neglegere-pos/actions/runs/52900482451) で 5f69325 の既存 full 検証が成功。ローカルでもポリシー、check、lint、単体（205 成功、既存の 1 スキップ）、build、worker 成功。2 CPU のローカル並行 E2E は 308/330 成功、22 失敗で全件成功を再現できていません。
- [Android Debug と iOS Simulator ビルド](https://github.com/ikuosaito1989/neglegere-pos/actions/runs/52900251931) が成功。[起動ジョブ](https://github.com/ikuosaito1989/neglegere-pos/actions/runs/52900482390) の iOS 側では 750×1334 の画面にレジ・5タブを確認。Android の初回ジョブはエミュレーター起動でタイムアウト。端末別の結果は PR の最新ジョブを参照してください。
- 同梱版テストでは Chromium でネイティブプラグインをモック。初回オフライン起動、端末内会計と復元、320px での連続フレーム、承認コールバックと認証保管、共有店舗の応答欠落と同じ会計 UUID の再送、期限切れ、権限失効を確認。別途ローカルの Next 版で作った合成商品の全店舗 JSON（形式 16）を同梱版へ手動選択して復元し、名称・価格とセッションなしを確認。再現時は別ターミナルでルートの `npm run build && npm start` を実行し、`POS_TEST_WEB_PORT=3000 node --test --test-name-pattern='Next Web' native/test.mjs`。

- [関連 API #522](https://github.com/ikuosaito1989/voice-clone/pull/522) は未公開です。認証に加え、返品サインと商品画像の背景編集もこの変更を必要とします。埋め込み画面にはセッション UUID とアプリ種別を指定し、固定した親オリジン・送信ウィンドウ・セッションを照合します。Web の従来の URL は維持します。
- Android では初回の仮想端末パスと起動設定を修正後、[API 35 でのオフライン起動と設定表示](https://github.com/ikuosaito1989/neglegere-pos/actions/runs/52913236645) を確認。画面外のバックアップ行をタップできなかったため、スクロールと座標検査を追加。最新版の成否は [PR #348](https://github.com/ikuosaito1989/neglegere-pos/pull/348) の実行記録を参照してください。

## PWA と同梱版の操作比較

リポジトリ直下で `npm run build` と `npm --prefix native run build` を実行し、`npm start -- -H 127.0.0.1 -p 3188` で起動します。別の端末でリポジトリ直下から実行します。

```sh
POS_COMPARE_PWA=1 node --test --test-name-pattern='PWA parity' native/test.mjs
```

Chromium で iPhone 相当の 375×667 と Android 相当の 320×568 を比較します。Web は standalone の CSS と判定を模擬し、Service Worker を止め、外部通信を遮断します。アプリは同梱ファイルとプラグインのモックを使います。両方で同じ手順を実行し、タブ名・本文の幅と上端・ガイド本文を照合します。本文からの右スワイプ、合成商品登録、再読み込み、350円の会計、在庫切れと売上反映を確認します。

初期店舗の自動ガイドは同梱版だけで表示します。実機のセーフエリアやキーボード、OSの戻る操作、PWAのキャッシュ、外部認証、カメラ、印刷・共有は別途確認が必要です。

## アプリ内更新

[署名付き配信の検証・停止・復帰手順](ota/README.md)（既定は無効）。

### 触覚フィードバックと入力操作

スキャン・会計完了・操作エラー・商品長押しの軽い触覚は、iOSのUIKit標準ジェネレータとAndroidの `View.performHapticFeedback` を使うオプション機能です。OSの触覚設定に従い、VIBRATE権限追加や外部ライブラリは不要です。既存アプリへのOTAだけで新しいネイティブプラグインを追加することはできないため、触覚を有効にするには新しいiOS/Androidバイナリをビルドして再インストールしてください。旧バイナリのままでも画面操作・会計には影響しません。端末のキーボードは既存Capacitor Keyboardで表示状態を確認し、安全な余白タップ・下引き時のみ閉じます。実ハードウェア振動強度・OSの触覚無効化・ソフトキーボードと日本語IMEは実機で確認してください。
