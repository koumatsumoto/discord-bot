# discord-bot

Discord Bot がアクセスできるチャンネルで、投稿の取得と送信を行う TypeScript CLI です。Node.js 24 または 26 が必要です。依存パッケージのインストールは不要です。

## 使い方

初回は `.env.sample` を `.env` にコピーし、次の2つを設定します。

- `DISCORD_BOT_TOKEN` は Developer Portal の **Bot → Token** で発行したトークンです。保存済みの値を使うか、手元にない場合は **Reset Token** で再発行します。再発行すると以前のトークンは失効します。
- `DISCORD_CHANNEL_ID` は対象チャンネルの ID です。Discord で開発者モードをオンにすると、チャンネルを右クリックして ID をコピーできます。

API の認証にはこの Bot トークンを使います。Application ID、Public Key、Client Secret は CLI の設定項目に含まれません。実際のトークンは Git の対象外になっている `.env` に保存してください。

```bash
cd ~/discord-bot
npm link

discord read --limit 3
discord send 'Botからの投稿テスト'
```

`npm link` を実行すると、どのディレクトリからでも `discord` を実行できます。設定はリポジトリにある `.env` から読み込みます。`fnm` などで Node.js のバージョンを切り替える場合は、使うバージョンごとに `npm link` を実行してください。

どちらのコマンドも結果を JSON で表示します。`read` は既定で直近10件を返し、`--limit` で1〜100件を指定できます。`send` は本文にメンションが含まれていても通知を発生させません。

## Discord 側の設定

対象のテキストチャンネルで Bot に「チャンネルを見る」「メッセージ履歴を読む」「メッセージを送信」を許可します。通常の投稿の本文を読むには、Developer Portal の Bot 設定で **Message Content Intent** を有効にします。スレッドに投稿する場合は「スレッドでメッセージを送信」も必要です。
