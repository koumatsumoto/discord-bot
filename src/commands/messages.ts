import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { readLimit, requireChannel, type Command } from "./options.ts";

const attachmentFormats = {
  image: {
    label: "PNG, JPEG, GIF, and WebP",
    types: new Map([
      [".png", "image/png"],
      [".jpg", "image/jpeg"],
      [".jpeg", "image/jpeg"],
      [".gif", "image/gif"],
      [".webp", "image/webp"],
    ]),
  },
  video: {
    label: "MP4, MOV, QT, and WebM",
    types: new Map([
      [".mp4", "video/mp4"],
      [".mov", "video/quicktime"],
      [".qt", "video/quicktime"],
      [".webm", "video/webm"],
    ]),
  },
};

type Attachment = { path: string; kind: keyof typeof attachmentFormats };
const maxAttachments = 10;

async function messageRequest(content: string | undefined, files: Attachment[]): Promise<RequestInit> {
  const payload = { content, allowed_mentions: { parse: [] } };
  if (files.length === 0) {
    return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
  }

  const form = new FormData();
  const attachments = files.map(({ path }, id) => ({ id, filename: basename(path) }));
  form.set("payload_json", JSON.stringify({ ...payload, attachments }));
  for (const [id, { path, kind }] of files.entries()) {
    const label = JSON.stringify(path);
    const option = `--${kind}`;
    const format = attachmentFormats[kind];
    const type = format.types.get(extname(path).toLowerCase());
    if (!type) {
      throw new Error(`${option} supports ${format.label} files. Unsupported file: ${label}.`);
    }
    const file = await stat(path).catch((cause: unknown) => {
      throw new Error(`Cannot access ${option} file ${label}.`, { cause });
    });
    if (!file.isFile() || file.size === 0) {
      throw new Error(`${option} requires a non-empty regular file. Invalid file: ${label}.`);
    }
    const blob = await openAsBlob(path, { type }).catch((cause: unknown) => {
      throw new Error(`Cannot open ${option} file ${label}.`, { cause });
    });
    form.set(`files[${id}]`, blob, attachments[id].filename);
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
    syntax: "send --channel <channel-id> [--image <path>]... [--video <path>] [--] [<message>]",
    summary: "Post text, images, or a video in one message to a channel or thread.",
    help: `OPTIONS AND ARGUMENTS
  --channel <channel-id>  Required. Use the channel or thread id from a list.
  --image <path>          Attach a local image file (${attachmentFormats.image.label}).
                          Repeat for up to ${maxAttachments} images in the order specified.
  --video <path>          Attach one local video file (${attachmentFormats.video.label}) after any images.
  <message>               Pass text as one shell argument. Use -- before text
                          that begins with a hyphen.
  Supply text, at least one attachment, or both. Attach up to ${maxAttachments} files
  in total. Relative paths resolve from the current directory.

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
  discord send --channel 123456789012345678 --image './photo.jpg'
  discord send --channel 123456789012345678 --image './before.png' --image './after.png' 'Before and after'
  discord send --channel 123456789012345678 --video './demo.mp4'
  discord send --channel 123456789012345678 --image './chart.png' --video './demo.mp4' 'Weekly report'
  discord send --channel 123456789012345678 -- '- Update'`,
    prepare(input) {
      const channelId = requireChannel(input);
      const { values, args, usageHint } = input;
      const images = values.image ?? [];
      const videos = values.video ?? [];
      const [video] = videos;
      if (args.length > 1 || values.limit !== undefined) {
        throw new Error(usageHint);
      }
      if (videos.length > 1) {
        throw new Error("send accepts at most one video per message.");
      }
      if (images.length + videos.length > maxAttachments) {
        const kind = video === undefined ? "images" : "attachments";
        throw new Error(`send accepts at most ${maxAttachments} ${kind} per message.`);
      }
      if (images.some(path => !path.trim())) {
        throw new Error("--image requires a local file path.");
      }
      if (video !== undefined && !video.trim()) {
        throw new Error("--video requires a local file path.");
      }
      const [message] = args;
      const content = message?.trim() ? message : undefined;
      const files: Attachment[] = images.map(path => ({ path, kind: "image" }));
      if (video !== undefined) files.push({ path: video, kind: "video" });
      if (!content && files.length === 0) {
        throw new Error("send requires text, an image, or a video.");
      }

      return async api => {
        const request = await messageRequest(content, files);
        if (video !== undefined) request.signal = AbortSignal.timeout(120_000);
        return api(`channels/${channelId}/messages`, request);
      };
    },
  },
];
