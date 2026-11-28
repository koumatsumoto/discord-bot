# discord-bot

Discord Bot が参加するサーバーとチャンネルを調べ、投稿の取得と送信を行う TypeScript CLI です。Node.js 24 または 26 が必要です。CLI の実行にビルドや依存パッケージのインストールは不要です。

## セットアップ

初回は `.env.sample` を `.env` にコピーし、`DISCORD_BOT_TOKEN` に Developer Portal の **Bot → Token** で発行した値を設定します。保存済みのトークンが手元にない場合は **Reset Token** で再発行できます。再発行すると以前のトークンは失効します。実際のトークンは Git の対象外になっている `.env` に保存してください。

```bash
cd ~/discord-bot
npm link
```

`npm link` 後はどのディレクトリからでも実行できます。`.env` はリポジトリ内のファイルを読み込みます。`fnm` などで Node.js のバージョンを切り替える場合は、使うバージョンごとに `npm link` を実行します。

`discord.ts` が入口だったバージョンから更新した場合は、使う Node.js バージョンごとに `npm link` を再実行し、リンク先を `main.ts` に更新してください。

## チャンネルを探して読み書きする

1. `discord guilds` の結果からサーバーの `id` をコピーします。1回で最大200件を取得でき、`--after <サーバーID>` で続きを取得できます。
2. その ID を `--guild` に渡して `discord channels` を実行します。スレッドを探すときは `discord threads` の結果にある `threads` 配列を見ます。目的の `name` に対応する `id` をコピーします。
3. `participants`、`read`、`send` では、対象のチャンネルまたはスレッドの ID を `--channel` で毎回指定します。

```bash
discord guilds
discord channels --guild 234567890123456789
discord threads --guild 234567890123456789
discord participants --channel 123456789012345678
discord read --channel 123456789012345678 --limit 3
discord send --channel 123456789012345678 'テキストのみ'
discord send --channel 123456789012345678 --image './写真.png' '写真を共有します'
discord send --channel 123456789012345678 --image './before.png' --image './after.png' '変更前後の比較'
discord send --channel 123456789012345678 --video './動画.mp4' '動画を共有します'
```

`--image` を繰り返すと、指定した順に画像を添付できます。対応形式は PNG、JPEG、GIF、WebP です。`--video` ではローカルの MP4、MOV、QT、WebM を1本添付できます。画像と動画は1件のメッセージに合計10ファイルまで添付でき、本文は省略できます。

結果は JSON で表示します。`discord --help` で全体の使い方、`discord send --help` のようにコマンドを指定すると、その引数、出力、必要な権限、実行例を確認できます。

`participants` は、テキスト・アナウンスチャンネルでは直近100件の投稿者を重複なしで返します。`--limit` で調べる投稿を最大500件まで増やせます。スレッドでは Discord の参加者一覧を使い、最大100人を取得します。結果の `source` で情報源を、`participants` でユーザーの ID、ユーザー名、表示名を確認できます。

## Discord 側の設定

対象のテキストチャンネルで Bot に「チャンネルを見る」「メッセージ履歴を読む」「メッセージを送信」を許可します。画像や動画を添付する場合は「ファイルを添付」（Attach Files）も許可します。通常の投稿の本文を読むには、Developer Portal の Bot 設定で **Message Content Intent** を有効にします。スレッドへの投稿には「スレッドでメッセージを送信」が必要です。

スレッドの参加者一覧を取得するには、Bot にスレッドへのアクセス権を与え、Developer Portal で **Server Members Intent** を有効にします。

## 開発

リポジトリ直下で実行します。テストは Discord の応答を模擬するため、トークンや `.env` は不要です。

```bash
npm ci
npm run typecheck
npm test
```

CI は Node.js 24 と 26 の両方で型チェックとテストを行います。
