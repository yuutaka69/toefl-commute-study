
# TOEFL 通勤学習

「今日の学習」は端末のカレンダー日付で教材を選びます。15分は先頭3教材、45分は9教材のコースです。1教材5分を目安にし、出題済みの教材より未出題の教材を優先します。コースを初めて開いた時点でその日の両コースが決まり、学習結果や設定を変えても当日の選択は維持されます。未出題の候補が尽きたら前回の出題が古い教材から再利用します。Reading と Speaking の既定の重みは2、その他は1です。学習した日が増えるにつれて C1 の抽選の重みが上がります。

- **今日の学習**から教材を開き、答え合わせや練習終了後に「学習結果を保存」を押します。採点した設問ごとに間違いの種類を変更できます。Speaking・Writing の記述課題・シャドーイングは自己評価で、正答率欄は空欄です。教材を開いている間のうち、画面が表示されている時間を記録します。
- **復習**は翌日から始まり、正解した日から3日後、7日後、21日後と続きます。間違えたら翌日からやり直します。復習枠は3教材につき1枠が目安です。期限を過ぎた復習は次のコースに繰り越します。選択式と語句補完では該当の設問、シャドーイングでは教材全体を出します。
- **学習記録・設定**で連続日数、技能別の学習時間、正答率と誤答分類、スコア推移を確認できます。スコアの初期値は2026-12-12の本番結果です。新しい受験結果は手入力します。同じ日のスコアを登録するとその日付の結果が更新されます。
- 学習データは端末のブラウザに保存されます。JSONエクスポートには日替わりの予定、復習キュー、ログ、スコア、出題の重みが入ります。インポートは確認後に日替わり学習のデータを置き換えます。従来の再生設定、従来の通勤セッションの位置、録音はそれぞれ元の保存先に残ります。
- **Day 1〜7** の教材と4技能別の演習、朝・夜の通勤モードはメニューから開けます。日替わりには接続が必要です。従来の通勤モードには7日分のオフライン保存があります。

## ローカルで確認する

Node.js 22 と Python 3 を使います。リポジトリのルートで次を実行します。

~~~powershell
node tools/validate-content.mjs
node --test tools/rolling.test.mjs tools/rotate.test.mjs
python -m http.server 18763 --bind 127.0.0.1
~~~

[ローカル版](http://127.0.0.1:18763/)を開き、「今日の学習」で15分・45分の切り替え、結果の保存、更新して同じ教材が並ぶこと、学習記録の書き出しと取り込みを確認します。日付を進めた確認にはブラウザのテスト用時計を使えます。確認が済んだらサーバーの端末で Ctrl+C を押します。

## 教材プール

- data/pool.json は日付から独立した在庫一覧です。各レコードは id、kind、category、title、theme、level、generatedAt、legacy、sections、questionCount、source、manifest、audio を持ちます。source は path、collection、index で教材本文を指します。
- 初期在庫は既存7日分の133件、試験用Listeningの4件、Readingの30件、Writingと通勤の語順整序・記述36件です。既存JSONから参照しており、音声と元の教材は従来の導線でも使います。従来導線の教材は固定在庫です。初期レコードではテーマに教材タイトル、レベルが空欄の資料では原則B2、学術ReadingではC1、生成日に元ファイルの最終コミット日を使っています。
- 新しい教材は data/items/<id>.json に1教材ずつ置きます。ツールが受け付けるスキーマは [tools/content-schema.mjs](tools/content-schema.mjs) にあります。レベルはB2かC1、テーマは内容を表す具体的な名称、生成日は YYYY-MM-DD です。id は小文字の英数字をハイフンで区切り、一度使ったidは再利用しません。
- 音声カテゴリは academic / conversation / announcement / response / repeat / interview です。前4種には prompt、options、0始まりの answer を持つ questions を付けます。repeat は復唱の間を指定した7文、interview は質問と回答例の音声ペアです。音声以外は reading の cloze / daily / academic、writing の order / email / discussion を使えます。採点できる設問数を questionCount に入れます。
- data/generation-ledger.json はアーカイブ済みを含む生成台帳です。テーマ名を正規化して同一難易度の重複を検出します。表現の異なる類似テーマは生成前のレビューで確認します。

## 週次で教材を入れ替える

1. 生成台帳とプールを確認し、未使用のテーマ×難易度を選びます。Reading・Speakingを中心に、Listening・Writing・シャドーイングにも使える教材を補充します。入れ替え対象の在庫は14〜21日相当（45分コース換算で126〜189教材）が目安です。初回は固定在庫から利用できます。入れ替え用が14日相当に達したら、日替わりの新規枠は入れ替え用から優先して選びます。固定在庫は不足時の出題と従来の演習に使います。
2. data/items/<id>.json に教材、audio/<id>/ にMP3と manifest.json を置きます。JSONには設問、解答、和訳、必要な音声をそろえます。データ構造は同じ形式の既存教材を参照してください。新規JSONの本文は当日や第何日目かに依存させません。
3. 次のような在庫レコードの配列を、一時ファイル batch.json に用意します。下記は短い応答教材1件の例です。

~~~json
[
  {
    "id": "campus-print-pin",
    "kind": "audio",
    "category": "response",
    "title": "学内プリンターの認証番号",
    "theme": "共有プリンターを認証番号で使う",
    "level": "B2",
    "generatedAt": "2026-12-17",
    "legacy": false,
    "sections": ["Listening", "Shadowing"],
    "questionCount": 1,
    "source": {"path": "data/items/campus-print-pin.json", "collection": [], "index": null},
    "manifest": "audio/campus-print-pin/manifest.json",
    "audio": ["audio/campus-print-pin/clip.mp3"]
  }
]
~~~

Reading の sections は ["Reading"]、Writing は ["Writing"]、repeat / interview は ["Speaking", "Shadowing"] です。音声のない教材では manifest に null、audio に空配列を指定します。生成日には実際の日付を使います。

4. 利用する全端末で当日付の学習JSONをエクスポートします。学習JSONと batch.json は作業用ファイルとしてリポジトリの外に置きます。複数端末の場合は --progress を端末分だけ指定します。最初にプレビューを実行し、アーカイブ予定を確認してから --apply を付けて反映します。

~~~powershell
node tools/rotate.mjs --batch ..\batch.json --progress ..\toefl-progress.json
node tools/rotate.mjs --batch ..\batch.json --progress ..\toefl-progress.json --apply
node tools/validate-content.mjs
node --test tools/rolling.test.mjs tools/rotate.test.mjs
git status --short
git diff
~~~

入れ替えは固定在庫、生成日から直近7日間の教材、エクスポートに含まれる直近7日間のコースと学習済み教材、復習キューの全項目を保護します。音声の合計は現行のファイルで150 MB以下です。在庫が上限を超えたら対象教材の本文とレコードを data/archive/ に残し、そのMP3と音声マニフェストを現行のツリーから外します。削除対象はコミット済みで変更のないファイルに限定し、Git履歴から復元できます。保護対象だけで上限を超える場合は反映を中止します。

公開後にほかの端末で学習した場合は、次の入れ替え前にその端末も書き出してください。予行から公開までの間に学習が進んだ場合も、新しい書き出しで候補を確認してください。保護する項目は、入れ替えに渡した書き出しの範囲で決まります。

### 音声を作る

- 各 segment の en を、voice の指定（例 en-US-JennyNeural）で事前に書き出します。速度指定がある場合は rate を使います。音声生成器が edge-tts の場合は、例として次のように1区間ずつ生成します。 [edge-tts の使い方](https://github.com/rany2/edge-tts)・[ffprobe の使い方](https://www.ffmpeg.org/ffprobe.html)

~~~powershell
uvx edge-tts --voice en-US-JennyNeural --rate=+0% --text "Is anyone sitting here?" --write-media segment.mp3
ffmpeg -i segment.mp3 -codec:a libmp3lame -b:a 48k -ac 1 clip.mp3
ffprobe -v error -show_entries format=duration -of csv=p=0 clip.mp3
~~~

- 複数の文は segments 順に音声をつなぎます。repeat では各区間後に pauseSeconds 分の無音を入れ、interview では質問と回答例を個別のMP3にして pairs の questionAudio / answerAudio に設定します。interview の audio には最初の質問を指定します。既存の48 kbpsのファイルを目安に、実際にイヤホンで聞いて速度、音量、文間、復唱時間を確認します。
- manifest.json の dataSha256 は教材JSONを UTF-8 とし、改行をLFにそろえた内容のSHA-256です。tracks はMP3の相対パスをキーとし、各値にMP3の sha256、長さ seconds、字幕同期の cues を入れます。cue は [segment番号, 英文内の開始位置, 英文内の終了位置, 開始秒, 終了秒] です。位置とsegment番号は0始まりで、終了位置は含みません。interview の個別音声では各ファイル内のsegment番号を0にします。字幕の同期位置を用意する前は cues に空配列を設定できます。MP3ハッシュは PowerShell の Get-FileHash で計算し、小文字で記録します。
