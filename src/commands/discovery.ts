import type { DiscordApi } from "../api.ts";
import { isDiscordId, type Command, type CommandArgs } from "./options.ts";

function validateListOptions({ values, args, usageHint }: CommandArgs) {
  if (args.length > 0 || values.channel !== undefined || values.limit !== undefined || values.image || values.video) {
    throw new Error(`Unexpected argument. ${usageHint}`);
  }
}

function listInGuild(input: CommandArgs, resource: "channels" | "threads/active") {
  validateListOptions(input);
  const guildId = input.values.guild?.trim() ?? "";
  if (!isDiscordId(guildId) || input.values.after !== undefined) {
    throw new Error(input.usageHint);
  }
  return (api: DiscordApi) => api(`guilds/${guildId}/${resource}`);
}

export const discoveryCommands: Command[] = [
  {
    name: "guilds",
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
    prepare(input) {
      validateListOptions(input);
      const after = input.values.after?.trim();
      if (input.values.guild !== undefined || (after !== undefined && !isDiscordId(after))) {
        throw new Error(input.usageHint);
      }
      const query = new URLSearchParams();
      if (after !== undefined) query.set("after", after);
      return api => api("users/@me/guilds", { query });
    },
  },
  {
    name: "channels",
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
    prepare: input => listInGuild(input, "channels"),
  },
  {
    name: "threads",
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
    prepare: input => listInGuild(input, "threads/active"),
  },
];
