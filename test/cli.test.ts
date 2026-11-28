import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const preload = fileURLToPath(new URL("fixtures/fetch.ts", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const temp = mkdtempSync(join(tmpdir(), "discord-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));

function copyCli(name: string) {
  const project = join(temp, name);
  mkdirSync(project);
  cpSync(join(root, "package.json"), join(project, "package.json"));
  cpSync(resolve(root, pkg.bin.discord), resolve(project, pkg.bin.discord));
  if (existsSync(join(root, "src"))) {
    cpSync(join(root, "src"), join(project, "src"), { recursive: true });
  }
  return resolve(project, pkg.bin.discord);
}

const entry = copyCli("project");
const guild = "234567890123456789";
const channel = "123456789012345678";
const base = "https://discord.com/api/v10";
const messagesUrl = `${base}/channels/${channel}/messages`;

type LoggedRequest = {
  url: string;
  method: string;
  authorization: string | null;
  userAgent: string | null;
  contentType: string | null;
  body?: unknown;
};

function run(args: string[], replies: object[] = [], options: { entry?: string; token?: string } = {}) {
  const cwd = mkdtempSync(join(temp, "cwd-"));
  const requestLog = join(cwd, "requests.jsonl");
  const env = { ...process.env };
  delete env.DISCORD_BOT_TOKEN;
  delete env.NODE_OPTIONS;
  delete env.NODE_V8_COVERAGE;
  if (options.token !== undefined) env.DISCORD_BOT_TOKEN = options.token;
  env.DISCORD_CHANNEL_ID = channel;
  env.TEST_REPLIES = JSON.stringify(replies);
  env.TEST_REQUEST_LOG = requestLog;
  const result = spawnSync(process.execPath, ["--import", preload, options.entry ?? entry, ...args], {
    cwd, env, encoding: "utf8", timeout: 5_000,
  });
  if (result.error) throw result.error;
  const requests: LoggedRequest[] = existsSync(requestLog)
    ? readFileSync(requestLog, "utf8").trim().split("\n").map(line => JSON.parse(line))
    : [];
  assert.equal(requests.length, replies.length, JSON.stringify({ args, stderr: result.stderr, requests }));
  return { ...result, requests };
}

function success(result: ReturnType<typeof run>) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

function failure(result: ReturnType<typeof run>, message: RegExp) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, message);
}

test("all help entry points work without a token", () => {
  const overview = run(["--help"]);
  assert.equal(overview.status, 0);
  assert.equal(overview.stderr, "");
  for (const args of [[], ["-h"], ["help"]]) {
    const result = run(args);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, overview.stdout);
  }
  for (const command of ["guilds", "channels", "threads", "read", "send", "participants"]) {
    assert.match(overview.stdout, new RegExp(`discord ${command}\\b`));
    const help = run([command, "--help"]);
    assert.equal(help.status, 0);
    assert.equal(help.stderr, "");
    assert.match(help.stdout, /USAGE/);
    assert.match(help.stdout, /OUTPUT/);
    assert.match(help.stdout, /EXAMPLES?/);
    if (command === "send") {
      assert.match(help.stdout, /up to 10 images in the order specified/);
      assert.match(help.stdout, /--image '\.\/before\.png' --image '\.\/after\.png'/);
      assert.match(help.stdout, /--video <path>/);
      assert.match(help.stdout, /120 seconds with a video/);
    }
    const topic = run(["help", command]);
    assert.equal(topic.status, 0);
    assert.equal(topic.stderr, "");
    assert.equal(topic.stdout, help.stdout);
  }
});

test("unknown commands, missing IDs and malformed options fail before authentication", () => {
  failure(run(["unknown"]), /Unknown command 'unknown'/);
  failure(run(["channels"]), /--guild/);
  for (const command of ["read", "send", "participants"]) {
    failure(run([command]), /Pass a numeric channel or thread ID/);
    failure(run([command, "--channel", "wrong"]), /Pass a numeric channel or thread ID/);
  }
  failure(run(["guilds", "--unknown"]), /--unknown/);
  failure(run(["channels", "--guild", guild, "--after", guild]), /--guild/);
});

test("configuration uses the entry point directory and prefers the environment", () => {
  const envEntry = copyCli("configured");
  writeFileSync(join(temp, "configured", ".env"), "DISCORD_BOT_TOKEN=file-token\n");
  for (const [token, expected] of [[undefined, "file-token"], ["process-token", "process-token"]]) {
    const result = run(["guilds"], [{ json: [] }], { entry: envEntry, token });
    assert.deepEqual(success(result), []);
    assert.equal(result.requests[0]?.authorization, `Bot ${expected}`);
  }
  failure(run(["guilds"]), /Set DISCORD_BOT_TOKEN/);
});

const auth = { token: "test-token" };

test("an environment token works even when the fallback .env cannot be read", () => {
  const envEntry = copyCli("unreadable-config");
  mkdirSync(join(temp, "unreadable-config", ".env"));
  const result = run(["guilds"], [{ json: [] }], { entry: envEntry, ...auth });
  assert.deepEqual(success(result), []);
  assert.equal(result.requests[0]?.authorization, "Bot test-token");
});

test("a malformed token is reported without printing its value", () => {
  const result = run(["guilds"], [], { token: "private-test-value\nsecond-line" });
  failure(result, /DISCORD_BOT_TOKEN/);
  assert.doesNotMatch(result.stderr, /private-test-value|second-line/);
});

test("conflicting target IDs fail before a request and identical IDs keep their meaning", () => {
  failure(run(["send", "--channel", channel, `--channel=${guild}`, "hello"], [], auth), /Conflicting --channel/);
  failure(run(["channels", `--guild=${guild}`, "--guild", channel], [], auth), /Conflicting --guild/);
  const result = run(["read", "--channel", channel, `--channel=${channel}`], [{ json: [] }], auth);
  assert.deepEqual(success(result), []);
  assert.equal(result.requests[0]?.url, `${messagesUrl}?limit=10`);
});

test("Discord IDs must fit in an unsigned 64-bit integer", () => {
  const maxId = "18446744073709551615";
  const overflow = "18446744073709551616";
  const result = run(["guilds", "--after", maxId], [{ json: [] }], auth);
  assert.deepEqual(success(result), []);
  assert.equal(result.requests[0]?.url, `${base}/users/@me/guilds?after=${maxId}`);
  failure(run(["guilds", "--after", overflow], [], auth), /--after/);
  failure(run(["channels", "--guild", overflow], [], auth), /--guild/);
  failure(run(["send", "--channel", overflow, "hello"], [], auth), /--channel/);
});

test("discovery forwards IDs as strings and preserves Discord response shapes", () => {
  const servers = [{ id: guild, name: "Test guild" }];
  const guilds = run(["guilds"], [{ json: servers }], auth);
  assert.deepEqual(success(guilds), servers);
  assert.equal(guilds.requests[0]?.url, `${base}/users/@me/guilds`);
  const next = run(["guilds", "--after", guild], [{ json: [] }], auth);
  assert.deepEqual(success(next), []);
  assert.equal(next.requests[0]?.url, `${base}/users/@me/guilds?after=${guild}`);

  const guildId = success(guilds)[0].id;
  const channels = [{ id: channel, name: "Test channel", type: 0, parent_id: "987654321098765432" }];
  const list = run(["channels", "--guild", guildId], [{ json: channels }], auth);
  assert.deepEqual(success(list), channels);
  assert.equal(list.requests[0]?.url, `${base}/guilds/${guild}/channels`);
  const threads = { threads: [{ id: channel, parent_id: guild }], members: [] };
  const active = run(["threads", "--guild", guildId], [{ json: threads }], auth);
  assert.deepEqual(success(active), threads);
  assert.equal(active.requests[0]?.url, `${base}/guilds/${guild}/threads/active`);
  const read = run(["read", "--channel", success(list)[0].id], [{ json: [] }], auth);
  assert.deepEqual(success(read), []);
  assert.equal(read.requests[0]?.url, `${messagesUrl}?limit=10`);
});

test("read accepts the endpoints of its limit range", () => {
  const args = ["read", "--channel", channel, "--limit"];
  const messages = [{ id: channel, content: "Sample" }];
  for (const limit of ["1", "100"]) {
    const result = run([...args, limit], [{ json: messages }], auth);
    assert.deepEqual(success(result), messages);
    assert.equal(result.requests[0]?.url, `${messagesUrl}?limit=${limit}`);
  }
  for (const limit of ["0", "101"]) failure(run([...args, limit]), /--limit/);
});

test("send posts JSON once and treats text after -- as a message", () => {
  const posted = { id: channel, attachments: [] };
  for (const text of [" @everyone ", "- update"]) {
    const result = run(["send", "--channel", channel, "--", text], [{ json: posted }], auth);
    assert.deepEqual(success(result), posted);
    assert.deepEqual(result.requests[0], {
      url: messagesUrl, method: "POST", authorization: "Bot test-token", contentType: "application/json",
      userAgent: "DiscordBot (https://github.com/koumatsumoto/discord-bot, 1.0)",
      body: { content: text, allowed_mentions: { parse: [] } },
    });
  }
});

test("send accepts an image with or without text", () => {
  const image = join(temp, "test image.PNG");
  const bytes = [137, 80, 78, 71];
  writeFileSync(image, Buffer.from(bytes));
  const posted = { id: channel, attachments: [{ filename: "test image.PNG" }] };
  for (const args of [[], ["caption"]]) {
    const result = run(["send", "--channel", channel, "--image", image, ...args], [{ json: posted }], auth);
    assert.deepEqual(success(result), posted);
    const request = result.requests[0];
    assert.equal(request?.url, messagesUrl);
    assert.equal(request?.method, "POST");
    assert.match(request?.contentType ?? "", /^multipart\/form-data; boundary=/);
    assert.deepEqual(request?.body, {
      payload: {
        ...(args.length ? { content: args[0] } : {}),
        allowed_mentions: { parse: [] },
        attachments: [{ id: 0, filename: "test image.PNG" }],
      },
      files: [{ field: "files[0]", name: "test image.PNG", type: "image/png", bytes }],
    });
  }
});

test("send posts multiple images once in the order supplied, up to ten files", () => {
  const before = { name: "z-before.png", type: "image/png", bytes: [137, 80, 78, 71] };
  const after = { name: "a-after.jpg", type: "image/jpeg", bytes: [255, 216, 255] };
  for (const { name, bytes } of [before, after]) {
    writeFileSync(join(temp, name), Buffer.from(bytes));
  }
  for (const { images, caption } of [
    { images: [before, after], caption: "Comparison" },
    { images: Array.from({ length: 5 }, () => [before, after]).flat(), caption: undefined },
  ]) {
    const flags = images.flatMap(({ name }) => ["--image", join("..", name)]);
    const attachments = images.map(({ name }, id) => ({ id, filename: name }));
    const posted = { id: channel, attachments };
    const result = run(["send", "--channel", channel, ...flags, ...(caption ? [caption] : [])], [{ json: posted }], auth);
    assert.deepEqual(success(result), posted);
    const request = result.requests[0];
    assert.equal(request?.url, messagesUrl);
    assert.equal(request?.method, "POST");
    assert.deepEqual(request?.body, {
      payload: {
        ...(caption ? { content: caption } : {}),
        allowed_mentions: { parse: [] },
        attachments,
      },
      files: images.map((image, id) => ({ field: `files[${id}]`, ...image })),
    });
  }
});

test("send rejects invalid inputs without posting and does not retry a timeout", () => {
  const args = ["send", "--channel", channel];
  const empty = join(temp, "empty.png");
  writeFileSync(empty, "");
  failure(run(args), /requires text/);
  failure(run([...args, "--image", empty], [], auth), /non-empty regular file/);
  failure(run([...args, "--image", "unsupported.svg"], [], auth), /supports PNG/);
  const result = run([...args, "message"], [{ timeout: true }], auth);
  failure(result, /timed out/);
  assert.equal(result.requests[0]?.method, "POST");
});

test("send attaches a video by itself or in a single post with images and text", () => {
  const image = { name: "preview.png", type: "image/png", bytes: [137, 80, 78, 71] };
  const videos = [
    { name: "動画.MP4", type: "video/mp4", bytes: [0, 0, 0, 20] },
    { name: "clip.mov", type: "video/quicktime", bytes: [0, 0, 0, 21] },
    { name: "clip.qt", type: "video/quicktime", bytes: [0, 0, 0, 22] },
    { name: "clip.webm", type: "video/webm", bytes: [26, 69, 223, 163] },
  ];
  for (const { name, bytes } of [image, ...videos]) writeFileSync(join(temp, name), Buffer.from(bytes));
  const args = ["send", "--channel", channel];
  for (const [index, video] of videos.entries()) {
    const images = index === 0 ? Array.from({ length: 9 }, () => image) : [];
    const flags = ["--video", join("..", video.name), ...images.flatMap(({ name }) => ["--image", join("..", name)])];
    const files = [...images, video];
    const attachments = files.map(({ name }, id) => ({ id, filename: name }));
    const posted = { id: channel, attachments };
    const result = run([...args, ...flags, ...(images.length ? ["Demo"] : [])], [{ json: posted }], auth);
    assert.deepEqual(success(result), posted);
    assert.equal(result.requests[0]?.method, "POST");
    assert.equal(result.requests[0]?.url, messagesUrl);
    assert.deepEqual(result.requests[0]?.body, {
      payload: { ...(images.length ? { content: "Demo" } : {}), allowed_mentions: { parse: [] }, attachments },
      files: files.map((file, id) => ({ field: `files[${id}]`, ...file })),
    });
  }
});

test("invalid videos and excess attachments fail without posting", () => {
  const args = ["send", "--channel", channel];
  const image = join(temp, "video-preview.png");
  writeFileSync(image, Buffer.from([137, 80, 78, 71]));
  const empty = join(temp, "empty-video.mp4");
  writeFileSync(empty, "");
  failure(run([...args, "--video", "a.mp4", "--video", "b.mp4"]), /at most one video/);
  failure(run([...args, "--video", "  "]), /requires a local file path/);
  failure(run([...args, "--video", image], [], auth), /--video supports MP4/);
  failure(run([...args, "--video", empty], [], auth), /non-empty regular file/);
  failure(run([...args, "--image", image, "--video", "missing.mp4"], [], auth), /Cannot access --video file/);
  const tenImages = Array.from({ length: 10 }, () => ["--image", image]).flat();
  failure(run([...args, ...tenImages, "--video", "a.mp4"]), /at most 10 attachments/);
  for (const command of [["guilds"], ["channels", "--guild", guild], ["threads", "--guild", guild],
    ["read", "--channel", channel], ["participants", "--channel", channel]]) {
    failure(run([...command, "--video", "a.mp4"]), /Use discord/);
  }
});

test("send rejects the whole batch if any image is invalid or more than ten are supplied", () => {
  const first = join(temp, "valid-first.png");
  writeFileSync(first, Buffer.from([137, 80, 78, 71]));
  const directory = join(temp, "directory.png");
  mkdirSync(directory);
  const images = ["send", "--channel", channel, "--image", first];
  for (const [path, error] of [
    ["   ", /requires a local file path/],
    ["unsupported-second.svg", /supports PNG.*unsupported-second\.svg/],
    ["missing-second.png", /Cannot access.*missing-second\.png/],
    [directory, /non-empty regular file.*directory\.png/],
  ] as const) {
    failure(run([...images, "--image", path], [], auth), error);
  }
  const tooMany = Array.from({ length: 10 }, () => ["--image", first]).flat();
  failure(run([...images, ...tooMany]), /at most 10 images/);
});

test("participants counts scanned messages, deduplicates authors across pages and excludes webhooks", () => {
  const args = ["participants", "--channel", channel, "--limit", "101"];
  const author = { id: "9", username: "user", global_name: "Global" };
  const page = Array.from({ length: 100 }, (_, i) => ({
    id: String(200 - i), author, member: { nick: "Nickname" }, ...(i === 1 ? { webhook_id: "50", author: { id: "50", username: "hook" } } : {}),
  }));
  const result = run(args, [{ json: { type: 0 } }, { json: page }, { json: [{ id: "100", author }] }], auth);
  assert.deepEqual(result.requests.map(request => request.url), [
    `${base}/channels/${channel}`, `${messagesUrl}?limit=100`, `${messagesUrl}?limit=1&before=101`,
  ]);
  assert.deepEqual(success(result), {
    channel_id: channel, source: "recent_message_authors", messages_scanned: 101,
    participants: [{ id: "9", username: "user", display_name: "Nickname", bot: false }],
  });
});

test("participants stops on empty or short message pages", () => {
  for (const page of [[], [{ id: "52", author: { id: "31", username: "bot", bot: true } }]]) {
    const result = run(["participants", "--channel", channel], [{ json: { type: 5 } }, { json: page }], auth);
    assert.equal(result.requests[1]?.url, `${messagesUrl}?limit=100`);
    assert.deepEqual(success(result), {
      channel_id: channel, source: "recent_message_authors", messages_scanned: page.length,
      participants: page.length ? [{ id: "31", username: "bot", display_name: "bot", bot: true }] : [],
    });
  }
});

test("participants uses the thread member endpoint, with a limit of at most 100", () => {
  const args = ["participants", "--channel", channel, "--limit"];
  const result = run([...args, "100"], [
    { json: { type: 11 } },
    { json: [{ user_id: "31" }, { user_id: "32", member: { user: { id: "32", username: "user", global_name: "Global" } } }] },
  ], auth);
  assert.equal(result.requests[1]?.url, `${base}/channels/${channel}/thread-members?with_member=true&limit=100`);
  assert.deepEqual(success(result), {
    channel_id: channel, source: "thread_members",
    participants: [
      { id: "31", username: null, display_name: null, bot: null },
      { id: "32", username: "user", display_name: "Global", bot: false },
    ],
  });
  failure(run([...args, "101"], [{ json: { type: 12 } }], auth), /For threads/);
  failure(run([...args, "1"], [{ json: { type: 2 } }], auth), /supports text channels/);
  failure(run([...args, "501"]), /--limit/);
});

test("HTTP failures include the API message or status text", () => {
  failure(run(["guilds"], [{ json: { message: "Missing Access" }, status: 403 }], auth), /HTTP 403: Missing Access/);
  failure(run(["guilds"], [{ text: "unavailable", status: 503 }], auth), /HTTP 503: Service Unavailable/);
});
