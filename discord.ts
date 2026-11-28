#!/usr/bin/env node
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { loadEnvFile } from "node:process";
import { parseArgs } from "node:util";

const imageTypes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);

const usage = `Discover Discord servers and channels, and read or post messages as a bot.

USAGE
  discord guilds [--after <guild-id>]
  discord channels --guild <guild-id>
  discord threads --guild <guild-id>
  discord read [--channel <id>] [--limit <1-100>]
  discord send [--channel <id>] [--image <path>] [--] [<message>]
  discord --help

INPUTS
  --guild <id>    Server ID from guilds. Required by channels and threads.
  --after <id>    For guilds. Only list servers with IDs greater than this ID.
  --channel <id>  Channel or thread ID as a decimal string. Overrides DISCORD_CHANNEL_ID.
  --limit <n>     For read. Fetch 1-100 recent messages (default: 10).
  --image <path>  For send. Attach one local PNG, JPEG, GIF, or WebP file.
                  Relative paths resolve from the working directory.
  <message>       Quote the text as one argument. Use -- before text that
                  starts with a hyphen. Send requires text, an image, or both.

CONFIGURATION
  DISCORD_BOT_TOKEN is required. For read and send, set DISCORD_CHANNEL_ID or pass
  --channel. Environment variables override values in the .env beside the CLI.

RESULTS AND SIDE EFFECTS
  guilds    Prints a JSON array of up to 200 joined servers with id and name.
  channels  Prints a JSON array of channels the bot can view, with id, name,
            type, and parent_id where present. Type 0 is a text channel. Use
            threads for active threads. Posting requires a send permission.
  threads   Prints a JSON object with threads (each with id, name, and parent_id)
            and members for active threads in the server.
  read      Prints a JSON array of messages, newest first, with id, author, content,
            and attachments. Requires View Channel and Read Message History.
            Message Content Intent is needed to read ordinary messages that do not
            mention the bot.
  send      Creates one Discord message and prints its JSON object, including id
            and attachments. Requires Send Messages (Send Messages in Threads for
            threads) and Attach Files for images. Mention notifications are disabled.
  Success: exit 0, JSON on stdout. Error: exit 1, diagnostic on stderr.
  Send requests are not retried. After a timeout, check for the message before retrying.

EXAMPLES
  discord guilds
  discord channels --guild 234567890123456789
  discord threads --guild 234567890123456789
  discord read --channel 123456789012345678 --limit 3
  discord send 'Status update'
  discord send --channel 123456789012345678 --image './chart.png' 'Weekly report'
  discord send --image './photo.jpg'`;

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      guild: { type: "string" },
      after: { type: "string" },
      channel: { type: "string" },
      image: { type: "string", multiple: true },
      limit: { type: "string" },
    },
    allowPositionals: true,
  });

  if (values.help || process.argv.length === 2) {
    console.log(usage);
    return;
  }

  const [command, message, ...extraArgs] = positionals;
  const listGuilds = command === "guilds";
  const listInGuild = command === "channels" || command === "threads";
  const snowflake = /^[1-9][0-9]{0,19}$/;
  const limit = values.limit ?? "10";
  const images = values.image ?? [];
  const [imagePath] = images;
  const content = message?.trim() ? message : undefined;
  const guildId = values.guild?.trim() ?? "";
  const after = values.after?.trim();

  if (listGuilds || listInGuild) {
    if (message !== undefined || values.channel !== undefined || values.limit !== undefined || images.length > 0) {
      throw new Error(`Unexpected argument for ${command}. See --help.`);
    }
    if (listGuilds && (values.guild !== undefined || (after !== undefined && !snowflake.test(after)))) {
      throw new Error("Use guilds [--after <guild-id>].");
    }
    if (listInGuild && (!snowflake.test(guildId) || after !== undefined)) {
      throw new Error(`Use ${command} --guild <guild-id> with a numeric server ID.`);
    }
  } else if (values.guild !== undefined || after !== undefined) {
    throw new Error("--guild is for channels and threads. --after is for guilds.");
  } else if (command === "read") {
    if (message !== undefined || images.length > 0 || !/^(?:[1-9][0-9]?|100)$/.test(limit)) {
      throw new Error("Use read [--channel <id>] [--limit <1-100>].");
    }
  } else if (command === "send") {
    if (extraArgs.length > 0 || values.limit !== undefined || images.length > 1) {
      throw new Error("Use send [--channel <id>] [--image <path>] [<message>].");
    }
    if (imagePath !== undefined && !imagePath.trim()) {
      throw new Error("--image requires a local file path.");
    }
    if (!content && !imagePath) {
      throw new Error("send requires text, an image, or both.");
    }
  } else {
    throw new Error("Specify guilds, channels, threads, read, or send. See --help.");
  }

  try {
    loadEnvFile(new URL(".env", import.meta.url));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error("Set DISCORD_BOT_TOKEN in .env.");
  }
  const url = new URL("https://discord.com/api/v10/");
  if (listGuilds) {
    url.pathname += "users/@me/guilds";
    if (after !== undefined) {
      url.searchParams.set("after", after);
    }
  } else if (listInGuild) {
    const resource = command === "channels" ? "channels" : "threads/active";
    url.pathname += `guilds/${guildId}/${resource}`;
  } else {
    const channelId = (values.channel ?? process.env.DISCORD_CHANNEL_ID)?.trim() ?? "";
    if (!snowflake.test(channelId)) {
      throw new Error("Pass a numeric channel ID with --channel or set DISCORD_CHANNEL_ID in .env.");
    }
    url.pathname += `channels/${channelId}/messages`;
  }

  const headers = new Headers({ Authorization: `Bot ${token}` });
  const request: RequestInit = { headers };
  if (command === "read") {
    url.searchParams.set("limit", limit);
  } else if (command === "send") {
    request.method = "POST";
    const payload = { content, allowed_mentions: { parse: [] } };
    if (imagePath) {
      const type = imageTypes.get(extname(imagePath).toLowerCase());
      if (!type) {
        throw new Error("--image supports PNG, JPEG, GIF, and WebP files.");
      }
      const file = await stat(imagePath);
      if (!file.isFile() || file.size === 0) {
        throw new Error("--image requires a non-empty regular file.");
      }

      const filename = basename(imagePath);
      const form = new FormData();
      form.set("payload_json", JSON.stringify({ ...payload, attachments: [{ id: 0, filename }] }));
      form.set("files[0]", await openAsBlob(imagePath, { type }), filename);
      request.body = form;
    } else {
      headers.set("Content-Type", "application/json");
      request.body = JSON.stringify(payload);
    }
  }

  const response = await fetch(url, { ...request, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(`Discord API HTTP ${response.status}: ${error?.message ?? response.statusText}`);
  }
  console.log(JSON.stringify(await response.json(), null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
