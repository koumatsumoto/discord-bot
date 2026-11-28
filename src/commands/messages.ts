import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { readLimit, requireChannel, type Command } from "./options.ts";

const imageTypes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);

async function messageRequest(content: string | undefined, imagePath: string | undefined): Promise<RequestInit> {
  const payload = { content, allowed_mentions: { parse: [] } };
  if (!imagePath) {
    return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
  }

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
  return { method: "POST", body: form };
}

export const messageCommands: Command[] = [
  {
    name: "read",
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
    prepare(input) {
      const channelId = requireChannel(input);
      const limit = readLimit(input, 10, 100);
      const query = new URLSearchParams({ limit: String(limit) });
      return api => api(`channels/${channelId}/messages`, { query });
    },
  },
  {
    name: "send",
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
    prepare(input) {
      const channelId = requireChannel(input);
      const { values, args, usageHint } = input;
      const images = values.image ?? [];
      if (args.length > 1 || values.limit !== undefined || images.length > 1) {
        throw new Error(usageHint);
      }
      const [imagePath] = images;
      if (imagePath !== undefined && !imagePath.trim()) {
        throw new Error("--image requires a local file path.");
      }
      const [message] = args;
      const content = message?.trim() ? message : undefined;
      if (!content && !imagePath) {
        throw new Error("send requires text, an image, or both.");
      }

      return async api => api(`channels/${channelId}/messages`, await messageRequest(content, imagePath));
    },
  },
];
