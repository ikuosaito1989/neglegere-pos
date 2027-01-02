# アプリのMotion移行（1.25.88）

Motion 12.43.0（MIT）を正確に固定。操作の認識・業務の状態・保存や認可と可視の動きを分離する。MotionのNativeAnimationはDOMとスナップショットのコンポジターに、MotionValueと共通frameは実際の指追従や位置補間に使用する。追加の有償機能は不要。

| 操作面 | 描画担当 | 安全境界 |
| --- | --- | --- |
| 右戻り・詳細 | detail-transition / back-drag-presentation | 同じ不透明面・同じXの全chrome、認可済みの単一背面、最大14%から0の影。新しいスナップショットの重複を禁止、同期skip/discardを維持 |
| 下部タブ | tab-glass-marker | 本物の5ボタン、選択・権限確定を待たせない光学レンズ |
| 下から出るシート・商品行・更新 | bottom-sheet / product-swipe-rows / use-pull-to-refresh | 元の操作・スクロール・未保存確認・削除/会計ガード |
| 印刷プレビュー | print-preview-image | 表示だけの拡大移動。原本・PDF/JPEG寸法を変えない |
| AI | chat-motion / pos-motion-presentation | 新着返信だけ、履歴再生なし。実データ・制限と表示を分離 |
| 操作感の小さい演出 | pos-motion-presentation | 押下、確認、スキャン枠、進捗、可視のskeleton。非表示への無制限ループなし |

ネイティブのスクロール・IME・キーボード・触覚・カメラ・splash、データ読取・認可・更新・業務、QR/帳票原本、公開LP/CMは変更しない。CSSは形状・静止状態・未hydrationのfallbackであり、WAAPI pseudo-elementを安全に利用できないWebViewだけが既存のスナップショットCSSを使う。View Transition自体がない場合は不透明な即時遷移。既存ルールどおり全画面のopacityアニメーションは作らない。

実ブラウザの連続フレーム、320/375/390px、Web/PWAとCapacitor mockを比較。物理iPhone/AndroidのOSコンポジターや実カメラ・印刷はこれらの結果とは区別する。
