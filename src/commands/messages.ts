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

const maxImages = 10;

async function messageRequest(content: string | undefined, imagePaths: string[]): Promise<RequestInit> {
  const payload = { content, allowed_mentions: { parse: [] } };
  if (imagePaths.length === 0) {
    return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
  }

  const form = new FormData();
  const attachments = imagePaths.map((path, id) => ({ id, filename: basename(path) }));
  form.set("payload_json", JSON.stringify({ ...payload, attachments }));
  for (const [id, imagePath] of imagePaths.entries()) {
    const label = JSON.stringify(imagePath);
    const type = imageTypes.get(extname(imagePath).toLowerCase());
    if (!type) {
      throw new Error(`--image supports PNG, JPEG, GIF, and WebP files. Unsupported file: ${label}.`);
    }
    const file = await stat(imagePath).catch((cause: unknown) => {
      throw new Error(`Cannot access --image file ${label}.`, { cause });
    });
    if (!file.isFile() || file.size === 0) {
      throw new Error(`--image requires a non-empty regular file. Invalid file: ${label}.`);
    }
    const blob = await openAsBlob(imagePath, { type }).catch((cause: unknown) => {
      throw new Error(`Cannot open --image file ${label}.`, { cause });
    });
    form.set(`files[${id}]`, blob, basename(imagePath));
  }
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
    syntax: "send --channel <channel-id> [--image <path>]... [--] [<message>]",
    summary: "Post text, images, or both in one message to a channel or thread.",
    help: `OPTIONS AND ARGUMENTS
  --channel <channel-id>  Required. Use the channel or thread id from a list.
  --image <path>          Attach a local PNG, JPEG, GIF, or WebP file.
                          Repeat for up to ${maxImages} images in the order specified.
                          Relative paths resolve from the current directory.
  <message>               Pass text as one shell argument. Use -- before text
                          that begins with a hyphen.
  Supply text, at least one image, or both.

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
  discord send --channel 123456789012345678 --image './before.png' --image './after.png' 'Before and after'
  discord send --channel 123456789012345678 -- '- Update'`,
    prepare(input) {
      const channelId = requireChannel(input);
      const { values, args, usageHint } = input;
      const images = values.image ?? [];
      if (args.length > 1 || values.limit !== undefined) {
        throw new Error(usageHint);
      }
      if (images.length > maxImages) {
        throw new Error(`send accepts at most ${maxImages} images per message.`);
      }
      if (images.some(path => !path.trim())) {
        throw new Error("--image requires a local file path.");
      }
      const [message] = args;
      const content = message?.trim() ? message : undefined;
      if (!content && images.length === 0) {
        throw new Error("send requires text, an image, or both.");
      }

      return async api => api(`channels/${channelId}/messages`, await messageRequest(content, images));
    },
  },
];
