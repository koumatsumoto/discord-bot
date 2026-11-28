#!/usr/bin/env node
import { loadEnvFile } from "node:process";
import { parseArgs } from "node:util";

const usage = `Usage:
  discord read [--limit <1-100>]
  discord send <message>

Set DISCORD_BOT_TOKEN and DISCORD_CHANNEL_ID in .env.
The read command defaults to the latest 10 messages.`;

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      limit: { type: "string" },
    },
    allowPositionals: true,
  });

  if (values.help || process.argv.length === 2) {
    console.log(usage);
    return;
  }

  const [command, message, ...extraArgs] = positionals;
  const limit = values.limit ?? "10";
  if (command === "read") {
    if (message !== undefined || !/^(?:[1-9][0-9]?|100)$/.test(limit)) {
      throw new Error("Use read [--limit <1-100>].");
    }
  } else if (command === "send") {
    if (!message?.trim() || extraArgs.length > 0 || values.limit !== undefined) {
      throw new Error("Use send <message> with one non-empty message.");
    }
  } else {
    throw new Error("Specify either 'read' or 'send'. See --help.");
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
  const channelId = process.env.DISCORD_CHANNEL_ID?.trim() ?? "";
  if (!/^[1-9][0-9]{0,19}$/.test(channelId)) {
    throw new Error("Set DISCORD_CHANNEL_ID to a numeric channel ID in .env.");
  }

  const url = new URL(`https://discord.com/api/v10/channels/${channelId}/messages`);
  const headers = new Headers({ Authorization: `Bot ${token}` });
  const request: RequestInit = { headers, signal: AbortSignal.timeout(15_000) };
  if (command === "read") {
    url.searchParams.set("limit", limit);
  } else {
    headers.set("Content-Type", "application/json");
    request.method = "POST";
    request.body = JSON.stringify({ content: message, allowed_mentions: { parse: [] } });
  }

  const response = await fetch(url, request);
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
