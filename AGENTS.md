# 開発ガイド

- Node.js 24 で npm ci。機能・共通コード・依存関係・ワークフロー変更時は npm run check、npm run lint、npm test、npm run build、npm run e2e、npm run worker を実行する。
- LPの表示変更（app/lp/page.tsx、app/lp/landing.css、public/lp 配下の画像・動画）だけの場合は、version.json のバージョン・日付更新を含めて検証CIを省略できる。通常の機能、カメラや動画プレイヤーの処理、依存関係、設定を含む変更は全CI。main公開時は最後に正常に公開されたコミットからの全差分で判定し、不明時は全CI。公開に必要なbuild・worker・本番配信照合は常に実行する。
- app は画面構成、components は表示と入力、lib/db.ts は永続化、lib/sales.ts は会計と集計を担当する。主要操作にネットワークを要求しない。
- Dexie の既存バージョン定義を残し、新バージョンの stores と必要な upgrade を追加する。バックアップ形式を変更するときはバージョンと移行テストも更新する。
- 会計の原子性、二重登録防止、過去の販売明細を維持する。IndexedDB の書き込みトランザクション中に外部通信を挟まない。
- public の生成済み JS・WASM や認証情報はコミットしない。実機検証は README の手順を使う。

- 新機能、操作手順・画面導線・利用条件の変更では、同じ変更内で公開操作マニュアル（public/manual-content/ja.json）と必要な関連画面・画像を更新する。AIヘルプが参照する内容も実際の仕様と一致させ、古い手順・制限のまま公開しない。操作に影響しない純粋な見た目や表記の修正では更新を省略できる。
- 画面遷移は iPhone・Android 共通で、階層の詳細画面に進むと右から、戻ると右へ退場する横スライドに統一する。共通の detailTransition / BackHeading / slideDetailDialog を再利用し、下部タブや確認・入力モーダル、カメラのネイティブ操作と区別する。既存のスワイプやOS戻る操作と二重にアニメーションしない。動きを減らす設定では省略し、会計・同期・保存処理とアニメーションを分離する。
