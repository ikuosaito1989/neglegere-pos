# 操作マニュアルの更新

本番入口：設定 → サポート → 操作マニュアル（/manual）。入門と5つのタブで全45記事。公開用の正本は `public/manual-content/ja.json`。本文も検索もこのファイルから作ります。AI問い合わせや外部検索は実装しません。

## 機能の対応表

|利用できる操作|照合先（省略名は同じディレクトリ）|記事ID|
|---|---|---|
|入門・端末準備／ホーム画面追加|app/layout.tsx, app/page.tsx, components/install-guide.tsx|first-sale,install,choose-store|
|商品登録・一覧・分類・検索・編集|components/products.tsx, product-filter, product-swipe-rows, paginated, lib/product-sort.ts|new-product,stock-tax,edit-product,find-product|
|商品コード設定・候補反映・外部検索|components/products.tsx, scanner, lib/product-code.ts, product-registration, jan-product-master|product-code,scan-trouble|
|商品写真・絵文字・背景編集|components/product-image-picker.tsx, product-background-editor, lib/photo.ts|product-image,background|
|CSV入出力・重複/上書き・共有条件|components/products.tsx, lib/csv.ts|csv-in,csv-out|
|値札QR・横縦・選択/一括/枚数・メニュー・帳票と保存|components/print.tsx, print-product-picker, lib/label.ts, catalog, print|labels,pick-print,catalog,print-output|
|カメラ・写真・ライト・未登録と品切れ|components/scanner.tsx, scan-tools, lib/scan.ts|scan,scan-trouble|
|カート・手動追加・保留/復帰/破棄・再試行|components/register.tsx, cart-holds, lib/cart-drafts.ts|cart,hold,cash-pay|
|値引き・お客様向け反転・支払い・QR・手書き見本|components/register.tsx, payment-amount-editor, receipt-preview, payment-qr|discount,cash-pay,cashless,receipt,payment-qr|
|売上履歴・集計・帳票CSV/PDF|components/reports.tsx, sales-export, lib/sales.ts, sales-documents, report-pdf|history,reports|
|返品数量・返金・受領サイン・取消|components/sale-return.tsx, refund-sign-editor, refund-sign-preview, components/reports.tsx|return,signature,undo|
|営業開始・入出金・照合・締め履歴|components/cash-closing.tsx, lib/cash.ts|cash-open,cash-close|
|店舗切り替え・追加/複製・削除/改名|components/shops.tsx, lib/duplicate-shop.ts|shop-add,shop-edit|
|ログイン・共有移行・退出・招待リンク・履歴・権限比較|components/sharing.tsx, role-guide, app/invite, lib/invite.ts|share,invite,join,roles,leave|
|初期同期・一時オフライン・在庫差異・再確認|app/page.tsx, components/use-pull-to-refresh.ts, lib/shared-offline.ts|offline,cash-close|
|全店舗バックアップ・復元・共有使用量|components/reports.tsx, shared-storage-usage, lib/backup.ts|backup,usage|
|テーマ・音・更新・運営/問い合わせ|components/theme-settings.tsx, sound-settings, app-update, reports|look-sound,theme,update|

## 変更の手順

1. 操作や権限を変えるPRではこの表を確認し、対応記事の目的・画面上の文言・順序・注意と関連リンクを同時に更新する。追加時のIDは小文字英数とハイフン。公開済みのIDは外部のしおりにも使われるので変更しない。
2. 記事の目的・手順・利用条件だけを記載し、内部実装や運用者向け情報を混ぜない。メッセージや取引例には実ユーザー・実店舗のデータを使わない。決済事業者・法制度の利用可否をアプリの仕様と混同しない。
3. 画面例はダミー店舗の実画面。製品チームが公開したLPの実画面を同一パスで再利用し、不足した画面は空のブラウザプロファイルで端末内サンプル商品を手動登録して撮る。実カメラの映り込み、他店のQRや署名は掲載しない。WebPにして画像の内容を説明するaltを付ける。設定・売上の例は対象のパネルを切り出す。
4. `npm test` は記事の重複ID・行き止まり・不明な関連・未収録画像を検出。`npm run e2e` は設定からの導線、検索・戻る、横幅とオフラインを確認する。公開時は /manual のHTML、本文JSON、画像を `verify-deploy.mjs` で確認する。
5. 利用者が読むものはこの構造化済み本文に限る。将来の問い合わせ機能も同じ公開文書を参照できるが、この変更は会計データの読み取りや回答APIを追加しない。

再撮影：ローカルでぽすを起動し、`node scripts/capture-manual.cjs` を実行します。既定は127.0.0.1:3000です。別ポートは MANUAL_LOCAL_PORT で指定します。外部通信を遮断した新しいブラウザプロファイルで撮影します。
