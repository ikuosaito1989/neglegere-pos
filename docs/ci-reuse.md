# POS CI 再利用ルール

正式 PR の通常 CI（型、lint、unit、build、Playwright、worker）は削りません。Draft PR のみ軽量検証とし、Ready for review のイベントで従来どおり全 CI（LP限定の場合は従来のLP判定）を実行します。main push の CI は、同じソースの全検証を PR で済ませた証拠を安全に再利用できる場合だけ省略します。公開用 build（`POS_MONITORING=1`）、worker build、Cloudflare 配信、version/BUILD_ID/公開資産照合は常に実行します。

## モード

- `draft`: Draft PR のみ。CIポリシー、型、lint、unit を実行、build・ブラウザインストール・E2E・worker は省略。チェック名を `draft-verify` として通常の `verify` から分離し、attest は起動しない。Ready for review 時には同じheadでも正式CIを実行し、その成功までマージしない。Draft 成功や証跡なし・軽量証跡は main の full/reuse に流用しない。

- `full`: 証拠がない/不明、手動実行、直接 push、配信済み親からの差異、安全性に関わる検証手順変更。全CI。
- `shadow`: 全 CI を完走した PR の実際の checkout tree が main と同一であることを確認できたが、このポリシーではまだ公開済みの shadow 成功を確認できない。main でも全 CI。
- `reuse`: 同じ厳格な PR 証拠が揃い、直前の正常公開がこのポリシーの shadow 全CI成功または検証済み reuse。main の重複検証のみ省略。
- `lp`: PR のLP限定判定と、最後の正常公開以降の全差分に対する LP 限定判定の両方、同一 tree、成功したLP CIの証跡が一致。全CI成功扱いにはしない。

初回導入は旧公開コミットにポリシーがなく全 CI。次の最初の適格な PR は shadow 全 CI。その正常公開結果が API で確認できた次の適格な PR から reuse。直前の公開が不成功・未確認、途中の直接 push・手動/LP-only・検証手順変更の場合は自動で full/shadow に戻ります。設定変数や人の判断によるゲート迂回はありません。

## 確認する証拠

1. main push の非強制・直前親、直前の Deploy POS の最新成功結果と各公開手順の成功を確認。
2. 同じリポジトリの main 向け、対象 merge commit に紐づく一意な merged PR を API で確認。PR の head、workflow ID/path、最新 run・最新試行の各 job/必須 step の success を確認（LP以外は全検証）。
3. PR CI の検証後、別の hosted runner が同じイベント SHA の checkout tree を純 JSON に記録。artifact は厳格に run・attempt・repository・PR・サイズ・digest・期限を照合し、単一の小さい JSON だけをメモリ内で読む。PR の成果物を本番で展開・実行しない。
4. GitHub の immutable merge commit object の tree/両親が証拠と一致、main の実 checkout tree と完全一致、今回 push の親と PR の検証基点が一致したことを確認。
5. 直前の正常公開の同一ポリシーを用いる。ワークフロー、設定、package scripts/lock、ビルドスクリプト、CIスクリプト、テストの実行設定やfixture、未知のパスの変更は full。アプリコードや通常テストケース自体の変更は正確に検証済みの tree に含まれる。symlinkやsubmodule変更は full。
6. API・証跡が欠落/破損/曖昧、成功後に別の試行が失敗、PR merge 後の再試行、期限超過、fork、別PR先行、証跡の tree/parents が取得不能、などは full。以前の成功 run を選び直さない。

## 時間と運用

同じ PR への追加 push・Ready for review・Draft への戻しでは前の実行をキャンセルします。main の公開実行の順序（`pos-production` と `cancel-in-progress: false`）は維持します。リポジトリの必須チェックには正式 `verify` を指定し、Ready for review 後の最新の全 CI（LP限定ならその証跡）を確認してマージしてください。

GitHub Actions の `Determine CI scope` にモード・理由を記録し、shadow/reuse は専用ステップに成功結果を残します。deploy の公開照合は常に必須です。PR証跡の runner はテストコードを実行せず、権限は read-only。

導入前後の比較は、同等の機能PRに対する PR 開始から公開完了までの wall time と、PR/main の全試行に含まれる各 job の実行時間（分単位切上げの合計）を区別します。キュー待ち時間を課金分数と混同しません。GitHub REST API の run および jobs（`filter=all`）で実測し、公開済み shadow のログと比較します。shard で runner を増やす案は別の最適化候補であり、重複CI省略の実測と、全テストの重複・欠落/不安定化がないことを確認してから導入します。

## 追加の安全な対象

`AGENTS.md`、手動カテゴリ索引生成スクリプト、明示された既存 native アプリソース・説明・テストケース、共有検索シナリオは、上記の全PR／tree証拠がある場合だけ main の検証重複を省略できます。native変更または共有検索シナリオには、同じPRの最新 POS native workflow における bundle と Android（実エミュレーター起動を含む）の全必須step成功が追加で必要です。macOSは従来どおり手動のみ。各jobのGitHub checkout記録の実際のmerge commitがWeb証跡のsourceと完全一致することを確認し、候補コードの後続ログは証拠にしません。ログ不明・別commit・最新run失敗はfullです。

対象はポリシーの明示リストに限定し、未知のnativeファイル、CI/workflow/設定/lockfile/nativeビルド／OTA／runner補助、一般テストfixtureや新規生成スクリプトはfullのままです。ポリシー更新版の初回はfull、最初の適格公開はshadowで全検証し、公開照合を通過してからreuse。Git/設定/lock/成功した実checkoutの同一性は検証しますが、GitHub-hostedランナーのOSイメージ自体の同一性は現スキーマの証明対象ではありません。
