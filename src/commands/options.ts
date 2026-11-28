import { parseArgs } from "node:util";
import type { DiscordApi } from "../api.ts";

export function parseCliArgs(args: string[]) {
  return parseArgs({
    args,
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
}

type ParsedValues = ReturnType<typeof parseCliArgs>["values"];

export type CommandArgs = {
  values: ParsedValues;
  args: string[];
  usageHint: string;
};

export type Command = {
  name: string;
  syntax: string;
  summary: string;
  help: string;
  prepare: (input: CommandArgs) => (api: DiscordApi) => Promise<unknown>;
};

export function isDiscordId(id: string): boolean {
  return /^[1-9][0-9]{0,19}$/.test(id);
}

export function requireChannel({ values, usageHint }: CommandArgs): string {
  if (values.guild !== undefined || values.after !== undefined) {
    throw new Error("--guild is for channels and threads. --after is for guilds.");
  }
  const channelId = values.channel?.trim() ?? "";
  if (!isDiscordId(channelId)) {
    throw new Error(`Pass a numeric channel or thread ID with --channel. ${usageHint}`);
  }
  return channelId;
}

export function readLimit({ values, args, usageHint }: CommandArgs, defaultLimit: number, max: number): number {
  const limit = values.limit ?? String(defaultLimit);
  if (args.length > 0 || values.image || values.video || !/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > max) {
    throw new Error(usageHint);
  }
  return Number(limit);
}
