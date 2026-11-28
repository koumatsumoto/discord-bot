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

const commands = new Map([
  ["guilds", {
    syntax: "guilds [--after <guild-id>]",
    summary: "List servers the bot has joined.",
    help: `OPTIONS
  --after <guild-id>  Return servers with IDs greater than this ID.

OUTPUT
  A JSON array of up to 200 server objects. Each has id and name.
  Pass a server's id to channels or threads as --guild. To page forward,
  pass the largest ID on the current page as --after.

EXAMPLES
  discord guilds
  discord guilds --after 234567890123456789`,
  }],
  ["channels", {
    syntax: "channels --guild <guild-id>",
    summary: "List channels the bot can view in a server.",
    help: `OPTIONS
  --guild <guild-id>  Required. Use a server id returned by guilds.

OUTPUT
  A JSON array of visible channels, including categories. Use name to identify
  a channel and id for --channel. Type 0 is a text channel, type 4 is a category,
  and parent_id identifies the parent category when present. For active threads,
  use threads. Message history and posting have separate permissions.

EXAMPLE
  discord channels --guild 234567890123456789`,
  }],
  ["threads", {
    syntax: "threads --guild <guild-id>",
    summary: "List active threads in a server.",
    help: `OPTIONS
  --guild <guild-id>  Required. Use a server id returned by guilds.

OUTPUT
  A JSON object with threads and members arrays. Look in threads for each
  thread's id, name, and parent_id (the parent channel). Pass the thread's own
  id as --channel to read or post in that thread. Members describes the bot's
  memberships in the returned threads.

EXAMPLE
  discord threads --guild 234567890123456789`,
  }],
  ["read", {
    syntax: "read --channel <channel-id> [--limit <n>]",
    summary: "Read recent messages from a channel or thread.",
    help: `OPTIONS
  --channel <channel-id>  Required. Use the channel or thread id from a list.
  --limit <n>             Fetch 1-100 recent messages (default 10).

OUTPUT
  A JSON array of messages, newest first. Message fields include id, author,
  content, and attachments.

DISCORD PERMISSIONS
  The bot needs View Channel and Read Message History. Enable Message Content
  Intent to read the body of ordinary messages that do not mention the bot.

EXAMPLE
  discord read --channel 123456789012345678 --limit 3`,
  }],
  ["send", {
    syntax: "send --channel <channel-id> [--image <path>] [--] [<message>]",
    summary: "Post text, one image, or both to a channel or thread.",
    help: `OPTIONS AND ARGUMENTS
  --channel <channel-id>  Required. Use the channel or thread id from a list.
  --image <path>          Attach one local PNG, JPEG, GIF, or WebP file.
                          Relative paths resolve from the current directory.
  <message>               Pass text as one shell argument. Use -- before text
                          that begins with a hyphen.
  Supply text, an image, or both.

OUTPUT AND SIDE EFFECTS
  Creates one Discord message. Returns the created message as a JSON object
  with id and attachments. Mention notifications are disabled. After a timeout,
  check the channel before retrying. Requests are sent once per invocation.

DISCORD PERMISSIONS
  The bot needs View Channel and Send Messages. For a thread, use Send Messages
  in Threads as the send permission. An image also requires Attach Files.

EXAMPLES
  discord send --channel 123456789012345678 'Status update'
  discord send --channel 123456789012345678 --image './chart.png' 'Weekly report'
  discord send --channel 123456789012345678 --image './photo.jpg'
  discord send --channel 123456789012345678 -- '- Update'`,
  }],
]);

const commonHelp = `CONFIGURATION AND EXIT STATUS
  Set DISCORD_BOT_TOKEN in the environment or in the .env beside the CLI.
  The environment takes precedence. Keep Discord IDs as decimal strings.
  Commands print JSON on stdout and exit 0 on success. Errors are printed on
  stderr and exit 1. Help prints text and works without a token.`;

const overview = `Discover servers and channels and read or post as a Discord bot.

USAGE
  discord --help
  discord <command> [arguments]
  discord <command> --help
  discord help [command]

COMMANDS
${Array.from(commands.values(), ({ syntax, summary }) => `  discord ${syntax}\n    ${summary}`).join("\n")}

FIND A CHANNEL AND USE IT
  1. Run discord guilds and copy the server's id.
  2. Run discord channels --guild 234567890123456789, replacing the example
     ID with the server's id. For a thread, use discord threads --guild with
     the same server ID and look in the returned threads array.
  3. Match the name and copy its id. Pass that id explicitly as --channel.
     discord read --channel 123456789012345678 --limit 3
     discord send --channel 123456789012345678 --image './chart.png' 'Report'

${commonHelp}`;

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

  const [command, message, ...extraArgs] = positionals;
  if (values.help || command === "help" || process.argv.length === 2) {
    if (command === "help" && extraArgs.length > 0) {
      throw new Error("Use discord help [command].");
    }
    const topic = command === "help" ? message : command;
    if (topic === undefined) {
      console.log(overview);
      return;
    }
    const details = commands.get(topic);
    if (!details) {
      throw new Error(`Unknown command '${topic}'. Run discord --help for the command list.`);
    }
    console.log(`${details.summary}\n\nUSAGE\n  discord ${details.syntax}\n\n${details.help}\n\n${commonHelp}`);
    return;
  }

  const definition = command === undefined ? undefined : commands.get(command);
  if (!definition) {
    throw new Error(command === undefined
      ? "Specify a command. Run discord --help for the command list."
      : `Unknown command '${command}'. Run discord --help for the command list.`);
  }
  const usageHint = `Use discord ${definition.syntax}. See discord ${command} --help.`;
  const listGuilds = command === "guilds";
  const listInGuild = command === "channels" || command === "threads";
  const snowflake = /^[1-9][0-9]{0,19}$/;
  const limit = values.limit ?? "10";
  const images = values.image ?? [];
  const [imagePath] = images;
  const content = message?.trim() ? message : undefined;
  const guildId = values.guild?.trim() ?? "";
  const after = values.after?.trim();
  const channelId = values.channel?.trim() ?? "";

  if (listGuilds || listInGuild) {
    if (message !== undefined || values.channel !== undefined || values.limit !== undefined || images.length > 0) {
      throw new Error(`Unexpected argument. ${usageHint}`);
    }
    if (listGuilds && (values.guild !== undefined || (after !== undefined && !snowflake.test(after)))) {
      throw new Error(usageHint);
    }
    if (listInGuild && (!snowflake.test(guildId) || after !== undefined)) {
      throw new Error(usageHint);
    }
  } else if (values.guild !== undefined || after !== undefined) {
    throw new Error("--guild is for channels and threads. --after is for guilds.");
  } else if (!snowflake.test(channelId)) {
    throw new Error(`Pass a numeric channel or thread ID with --channel. ${usageHint}`);
  } else if (command === "read") {
    if (message !== undefined || images.length > 0 || !/^(?:[1-9][0-9]?|100)$/.test(limit)) {
      throw new Error(usageHint);
    }
  } else if (command === "send") {
    if (extraArgs.length > 0 || values.limit !== undefined || images.length > 1) {
      throw new Error(usageHint);
    }
    if (imagePath !== undefined && !imagePath.trim()) {
      throw new Error("--image requires a local file path.");
    }
    if (!content && !imagePath) {
      throw new Error("send requires text, an image, or both.");
    }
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
    throw new Error("Set DISCORD_BOT_TOKEN in the environment or in the .env beside the CLI.");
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
