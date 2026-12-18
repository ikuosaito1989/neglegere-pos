# 開発ガイド

- Node.js 24 で npm ci。変更時は npm run check、npm run lint、npm test、npm run build、npm run e2e、npm run worker を実行する。
- app は画面構成、components は表示と入力、lib/db.ts は永続化、lib/sales.ts は会計と集計を担当する。主要操作にネットワークを要求しない。
- Dexie の既存バージョン定義を残し、新バージョンの stores と必要な upgrade を追加する。バックアップ形式を変更するときはバージョンと移行テストも更新する。
- 会計の原子性、二重登録防止、過去の販売明細を維持する。IndexedDB の書き込みトランザクション中に外部通信を挟まない。
- public の生成済み JS・WASM や認証情報はコミットしない。実機検証は README の手順を使う。
