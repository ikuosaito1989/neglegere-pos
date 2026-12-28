# 設定画面の構成比較（2026-12-28）

## 比較対象と方法

POS 8サービスと業務サービス2サービスを選び、公式操作・設定資料で確認できるメニュー区分を比較した。市場シェア順、ユーザーの操作頻度調査、UX実験ではない。資料に掲載されない画面や順序は推測しない。下表の○は資料で確認できた分類、—は対象外または未確認。業務サービスの支払い設定（事業者の契約料金等）はPOSの決済方法と区別した。

| サービス | 確認できた分類・入口 | POS支払方法の設定 | 端末・表示と業務設定を分離 |
| --- | --- | --- | --- |
| [Airレジ](https://faq.airregi.jp/hc/ja/articles/202423284) | AirIDに店舗・スタッフ情報、レジ設定に基本・支払い・周辺機器、使い方はホームの別入口 | ○ | ○ |
| [スマレジ](https://help.smaregi.jp/hc/ja/articles/115010411887) | 店舗ごとのアプリ設定・販売・商品・端末設定、[端末の音や表示](https://help.smaregi.jp/hc/ja/articles/203440818)、[データ管理](https://help.smaregi.jp/hc/ja/articles/202934208) | ○ | ○ |
| [Square POS](https://squareup.com/help/jp/ja/article/8114-create-and-manage-device-profiles) | アカウント配下の[事業・店舗](https://squareup.com/help/jp/ja/article/5580-manage-multiple-locations-with-square)、お会計・セキュリティ・表示モード、[支払い](https://squareup.com/help/jp/ja/article/6389-manage-payment-types-with-the-square-app) | ○ | ○ |
| [STORES](https://help.stores.jp/hc/ja/articles/61606251682969) | 機能を販売・サイト・資金・連携・通知に分類、レジアプリにも[サポート](https://help.stores.jp/hc/ja/articles/50375631288601)の入口 | — | — |
| [Shopify POS](https://help.shopify.com/en/manual/sell-in-person/getting-started/app-settings) | POSの表示・画面ロック等と管理画面の[店舗・スタッフ](https://help.shopify.com/en/manual/sell-in-person/getting-started/shopify-pos-from-admin/overview)、[決済設定](https://help.shopify.com/en/manual/sell-in-person/shopify-pos/customize-pos/pos-editor)を区別。接続状況・同期は[Connectivity](https://help.shopify.com/en/manual/sell-in-person/shopify-pos/troubleshooting) | ○ | ○ |
| [Loyverse POS](https://help.loyverse.com/help/setting-your-shop-loyverse-back) | バックオフィスで店舗と端末、POSの設定でプリンター・表示機器・[支払方法](https://help.loyverse.com/help/configuring-payment-types-loyverse)・一般（[カメラ等](https://help.loyverse.com/help/barcodes-scanning-built-device)） | ○ | ○ |
| [ユビレジ](https://help.ubiregi.jp/%E5%90%84%E7%94%BB%E9%9D%A2%E3%81%AE%E8%AA%AC%E6%98%8E-6758ecc6c8c6fb2c37216ee6) | 商品・支払い・レジ担当者の設定とアプリ設定を分ける。[同期・転送](https://help.ubiregi.jp/%E3%83%A6%E3%83%93%E3%83%AC%E3%82%B8%E3%81%AE%E4%BC%9A%E8%A8%88%E3%83%87%E3%83%BC%E3%82%BF%E3%82%92%E8%BB%A2%E9%80%81%E3%81%99%E3%82%8B-684faeec5bb983583f2df252) | ○ | ○ |
| [Lightspeed Retail](https://x-series-support.lightspeedhq.com/hc/en-us/articles/25534118889115-Navigating-in-Retail-POS-X-Series) | Setupに基本・契約・店舗・レジ・支払方法・税、Sellにレジ設定・ローカル同期状態 | ○ | — |
| [PayPay for Business](https://paypay.ne.jp/help-merchant/b0842/) | 左上で加盟店・店舗を切替、プロフィールと資金関連の設定を分類 | — | — |
| [freee](https://support.freee.co.jp/hc/ja/articles/218009883) | ユーザー管理、事業所管理（情報・権限・契約等）、プロダクト管理を区分 | — | — |

- 目的別の設定分類：10/10で確認。
- POS用の決済・支払い方法の設定：7/8で確認。
- POSの端末・表示設定と業務の設定を別メニュー・項目群として確認：6/8。
- 同期・データの確認入口：スマレジ、Shopify POS、ユビレジ、Lightspeed の4サービスで資料上確認できた。クラウド専用サービスのデータ管理と端末内データ主体の「ぽす」は同じではない。

## ぽすに適用する構成

店の情報と共有を先にまとめ、店舗選択と設定対象を分かりやすくする。登録不要の端末内店舗でも店舗情報が最初に見つかり、ログインは任意。レジの業務設定と端末固有の外観・読み取り音を分ける。保存容量とバックアップを一か所にし、サポート・法的情報・更新確認は末尾に配置。上部のAIヘルプボタンは維持する。

1. 店舗・アカウント — 店舗情報、アカウント管理、店舗参加／スタッフ招待
2. レジ設定 — 決済方法（既存の管理者条件に従う。権限のない利用者には空グループも表示しない）
3. 端末・画面 — 画面テーマ、スキャン音
4. データ管理 — ご利用状況（対象のみ）、バックアップ（端末内のみ）。端末容量は不足時の警告から確認する。
5. サポート・情報 — マニュアル、AIヘルプ、お問い合わせ・運営、法的情報、バージョン・更新

既存のカードと各操作をそのまま使用し、不要な詳細画面を増やさない。権限・API・バックアップ操作・保存処理・更新ロジックは変更しない。公開マニュアルは新しいグループ名に合わせる。既存の設定カードの画像はカード単体のため、その内容と操作は変わらない。
