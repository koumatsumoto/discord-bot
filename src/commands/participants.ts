import type { DiscordApi } from "../api.ts";
import { readLimit, requireChannel, type Command } from "./options.ts";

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

function participant(id: string, user?: DiscordUser, nickname?: string | null) {
  return {
    id,
    username: user?.username ?? null,
    display_name: nickname ?? user?.global_name ?? user?.username ?? null,
    bot: user ? user.bot === true : null,
  };
}

async function listParticipants(channelId: string, limit: number, api: DiscordApi) {
  const path = `channels/${channelId}`;
  const channel = await api<{ type: number }>(path);

  // Discord channel types 10–12 are announcement, public, and private threads.
  if ([10, 11, 12].includes(channel.type)) {
    if (limit > 100) {
      throw new Error("For threads, --limit must be between 1 and 100.");
    }
    const query = new URLSearchParams({ with_member: "true", limit: String(limit) });
    const members = await api<ThreadMember[]>(`${path}/thread-members`, { query });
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
  const query = new URLSearchParams();
  while (scanned < limit) {
    const pageSize = Math.min(limit - scanned, 100);
    query.set("limit", String(pageSize));
    const messages = await api<ChannelMessage[]>(`${path}/messages`, { query });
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
    query.set("before", oldest.id);
  }
  return { channel_id: channelId, source: "recent_message_authors", messages_scanned: scanned, participants: [...authors.values()] };
}

export const participantsCommand: Command = {
  name: "participants",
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
  prepare(input) {
    const channelId = requireChannel(input);
    const limit = readLimit(input, 100, 500);
    return api => listParticipants(channelId, limit, api);
  },
};
