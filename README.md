# discord-bot

Discord Bot が参加するサーバーとチャンネルを調べ、投稿の取得と送信を行う TypeScript CLI です。Node.js 24 または 26 が必要です。依存パッケージのインストールは不要です。

## 使い方

初回は `.env.sample` を `.env` にコピーして設定します。

- `DISCORD_BOT_TOKEN` は Developer Portal の **Bot → Token** で発行したトークンです。保存済みの値を使うか、手元にない場合は **Reset Token** で再発行します。再発行すると以前のトークンは失効します。
- `DISCORD_CHANNEL_ID` は既定のチャンネル ID です。`read` と `send` の `--channel <ID>` で上書きできます。毎回 `--channel` を指定する場合は省略できます。Discord で開発者モードをオンにすると、チャンネルを右クリックして ID をコピーできます。

API の認証にはこの Bot トークンを使います。Application ID、Public Key、Client Secret は CLI の設定項目に含まれません。実際のトークンは Git の対象外になっている `.env` に保存してください。

```bash
cd ~/discord-bot
npm link

discord guilds
discord channels --guild 234567890123456789
discord threads --guild 234567890123456789
discord read --limit 3
discord read --channel 123456789012345678 --limit 3
discord send 'テキストのみ'
discord send --channel 123456789012345678 --image './写真.png' '写真を共有します'
discord send --image './写真.png'
```

`npm link` を実行すると、どのディレクトリからでも `discord` を実行できます。設定はリポジトリにある `.env` から読み込みます。`fnm` などで Node.js のバージョンを切り替える場合は、使うバージョンごとに `npm link` を実行してください。

結果は JSON で表示します。`guilds` で取得したサーバーの `id` を `--guild` に渡すと、閲覧できるチャンネルやアクティブなスレッドを取得できます。チャンネルとスレッドの `name` が名前、`id` が `read` や `send` の `--channel` に渡す値です。`threads` では `.threads` 配列にスレッドが入ります。`guilds` は最大200件を返し、`--after <サーバーID>` で続きのページを取得できます。

`read` は既定で直近10件を返し、`--limit` で1〜100件を指定できます。`send` の `--image` は PNG、JPEG、GIF、WebP の画像を1枚添付します。画像の相対パスは実行したディレクトリから解決されます。本文のメンションは通知を発生させません。引数と出力の詳細は `discord --help` で確認できます。

## Discord 側の設定

対象のテキストチャンネルで Bot に「チャンネルを見る」「メッセージ履歴を読む」「メッセージを送信」を許可します。画像を添付する場合は「ファイルを添付」（Attach Files）も許可します。通常の投稿の本文を読むには、Developer Portal の Bot 設定で **Message Content Intent** を有効にします。スレッドへの投稿には「スレッドでメッセージを送信」が必要です。
