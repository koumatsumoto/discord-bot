#!/usr/bin/env node
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { loadEnvFile } from "node:process";
import { parseArgs } from "node:util";

const apiBase = "https://discord.com/api/v10/";

const imageTypes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);

const videoTypes = new Map([
  [".mp4", "video/mp4"],
  [".mov", "video/quicktime"],
  [".qt", "video/quicktime"],
  [".webm", "video/webm"],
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
  ["participants", {
    syntax: "participants --channel <channel-id> [--limit <n>]",
    summary: "List recent authors in a text channel or members of a thread.",
    help: `OPTIONS
  --channel <channel-id>  Required. Use the channel or thread id from a list.
  --limit <n>             Default 100. Scan up to 500 recent messages in a
                          text channel or request up to 100 thread members.

OUTPUT
  A JSON object with channel_id, source, and participants. Each participant
  has id, username, display_name, and bot. Profile fields can be null when
  Discord omits them.
  recent_message_authors lists distinct authors of the sampled messages and
  includes messages_scanned. It covers people or bots that posted in that sample.
  thread_members lists members from Discord's thread membership endpoint.

DISCORD PERMISSIONS
  Text and announcement channels require View Channel and Read Message History.
  Listing thread members requires the Server Members Intent (GUILD_MEMBERS)
  and access to the thread.

EXAMPLES
  discord participants --channel 123456789012345678
  discord participants --channel 123456789012345678 --limit 500`,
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
    syntax: "send --channel <channel-id> [--image <path>] [--video <path>] [--] [<message>]",
    summary: "Post text, an image, or a video to a channel or thread.",
    help: `OPTIONS AND ARGUMENTS
  --channel <channel-id>  Required. Use the channel or thread id from a list.
  --image <path>          Attach one local PNG, JPEG, GIF, or WebP file.
  --video <path>          Attach one local MP4, MOV, QT, or WebM file.
  <message>               Pass text as one shell argument. Use -- before text
                          that begins with a hyphen.
  Supply at least one of text, an image, and a video. You can combine all three.
  Relative paths resolve from the current directory.

OUTPUT AND SIDE EFFECTS
  Creates one Discord message. Returns the created message as a JSON object
  with id and attachments. Mention notifications are disabled. The request
  timeout is 15 seconds, or 120 seconds with a video. After a timeout, check
  the channel before retrying. Requests are sent once per invocation.

DISCORD PERMISSIONS
  The bot needs View Channel and Send Messages. For a thread, use Send Messages
  in Threads as the send permission. Attachments also require Attach Files.

EXAMPLES
  discord send --channel 123456789012345678 'Status update'
  discord send --channel 123456789012345678 --image './chart.png' 'Weekly report'
  discord send --channel 123456789012345678 --video './demo.mp4'
  discord send --channel 123456789012345678 --image './chart.png' --video './demo.mp4' 'Weekly report'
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
     discord participants --channel 123456789012345678
     discord read --channel 123456789012345678 --limit 3
     discord send --channel 123456789012345678 --image './chart.png' 'Report'

${commonHelp}`;

type DiscordUser = {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
};

type ChannelMessage = {
  id: string;
  author: DiscordUser;
  member?: { nick?: string | null };
  webhook_id?: string;
};

type ThreadMember = {
  user_id: string;
  member?: { user?: DiscordUser; nick?: string | null };
};

async function discordJson<T = unknown>(url: URL, request: RequestInit, timeoutMs = 15_000): Promise<T> {
  const response = await fetch(url, { ...request, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(`Discord API HTTP ${response.status}: ${error?.message ?? response.statusText}`);
  }
  return response.json();
}

function participant(id: string, user?: DiscordUser, nickname?: string | null) {
  return {
    id,
    username: user?.username ?? null,
    display_name: nickname ?? user?.global_name ?? user?.username ?? null,
    bot: user ? user.bot === true : null,
  };
}

async function listParticipants(channelId: string, limit: number, request: RequestInit) {
  const url = new URL(`channels/${channelId}`, apiBase);
  const channel = await discordJson<{ type: number }>(url, request);

  // Discord channel types 10–12 are announcement, public, and private threads.
  if ([10, 11, 12].includes(channel.type)) {
    if (limit > 100) {
      throw new Error("For threads, --limit must be between 1 and 100.");
    }
    url.pathname += "/thread-members";
    url.searchParams.set("with_member", "true");
    url.searchParams.set("limit", String(limit));
    const members = await discordJson<ThreadMember[]>(url, request);
    return {
      channel_id: channelId,
      source: "thread_members",
      participants: members.map(({ user_id, member }) => participant(user_id, member?.user, member?.nick)),
    };
  }

  // Discord channel types 0 and 5 are guild text and announcement channels.
  if (channel.type !== 0 && channel.type !== 5) {
    throw new Error("participants supports text channels, announcement channels, and threads.");
  }

  const authors = new Map<string, ReturnType<typeof participant>>();
  let scanned = 0;
  url.pathname += "/messages";
  while (scanned < limit) {
    const pageSize = Math.min(limit - scanned, 100);
    url.searchParams.set("limit", String(pageSize));
    const messages = await discordJson<ChannelMessage[]>(url, request);
    scanned += messages.length;
    for (const { webhook_id, author, member } of messages) {
      if (!webhook_id && !authors.has(author.id)) {
        authors.set(author.id, participant(author.id, author, member?.nick));
      }
    }
    const oldest = messages.at(-1);
    if (!oldest || messages.length < pageSize) {
      break;
    }
    url.searchParams.set("before", oldest.id);
  }
  return { channel_id: channelId, source: "recent_message_authors", messages_scanned: scanned, participants: [...authors.values()] };
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      guild: { type: "string" },
      after: { type: "string" },
      channel: { type: "string" },
      image: { type: "string", multiple: true },
      video: { type: "string", multiple: true },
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
  const participants = command === "participants";
  const snowflake = /^[1-9][0-9]{0,19}$/;
  const limit = values.limit ?? (participants ? "100" : "10");
  const media = [
    { option: "--image", paths: values.image ?? [], types: imageTypes },
    { option: "--video", paths: values.video ?? [], types: videoTypes },
  ];
  const hasAttachments = media.some(({ paths }) => paths.length > 0);
  const content = message?.trim() ? message : undefined;
  const guildId = values.guild?.trim() ?? "";
  const after = values.after?.trim();
  const channelId = values.channel?.trim() ?? "";

  if (listGuilds || listInGuild) {
    if (message !== undefined || values.channel !== undefined || values.limit !== undefined || hasAttachments) {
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
  } else if (command === "read" || participants) {
    const maxLimit = participants ? 500 : 100;
    if (message !== undefined || hasAttachments || !/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > maxLimit) {
      throw new Error(usageHint);
    }
  } else if (command === "send") {
    if (extraArgs.length > 0 || values.limit !== undefined || media.some(({ paths }) => paths.length > 1)) {
      throw new Error(usageHint);
    }
    for (const { option, paths: [path] } of media) {
      if (path !== undefined && !path.trim()) {
        throw new Error(`${option} requires a local file path.`);
      }
    }
    if (!content && !hasAttachments) {
      throw new Error("send requires text, an image, or a video.");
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
  const headers = new Headers({ Authorization: `Bot ${token}` });
  const request: RequestInit = { headers };
  if (participants) {
    console.log(JSON.stringify(await listParticipants(channelId, Number(limit), request), null, 2));
    return;
  }

  const url = new URL(apiBase);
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

  if (command === "read") {
    url.searchParams.set("limit", limit);
  } else if (command === "send") {
    request.method = "POST";
    const payload = { content, allowed_mentions: { parse: [] } };
    if (hasAttachments) {
      const form = new FormData();
      const attachments: { id: number; filename: string }[] = [];
      for (const { option, paths: [path], types } of media) {
        if (path === undefined) {
          continue;
        }
        const type = types.get(extname(path).toLowerCase());
        if (!type) {
          throw new Error(`${option} supports ${[...types.keys()].join(", ")} files.`);
        }
        const file = await stat(path);
        if (!file.isFile() || file.size === 0) {
          throw new Error(`${option} requires a non-empty regular file.`);
        }

        const id = attachments.length;
        const filename = basename(path);
        form.set(`files[${id}]`, await openAsBlob(path, { type }), filename);
        attachments.push({ id, filename });
      }
      form.set("payload_json", JSON.stringify({ ...payload, attachments }));
      request.body = form;
    } else {
      headers.set("Content-Type", "application/json");
      request.body = JSON.stringify(payload);
    }
  }

  const timeoutMs = values.video?.length ? 120_000 : undefined;
  console.log(JSON.stringify(await discordJson(url, request, timeoutMs), null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
