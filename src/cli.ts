import { createDiscordApi } from "./api.ts";
import { discoveryCommands } from "./commands/discovery.ts";
import { messageCommands } from "./commands/messages.ts";
import { parseCliArgs } from "./commands/options.ts";
import { participantsCommand } from "./commands/participants.ts";

const commands = new Map(
  [...discoveryCommands, participantsCommand, ...messageCommands].map(command => [command.name, command]),
);

const commonHelp = `CONFIGURATION AND EXIT STATUS
  Set DISCORD_BOT_TOKEN in the environment or in the .env beside the CLI.
  The environment takes precedence. Use one target ID per command. Discord IDs
  are positive, unsigned 64-bit integers. Keep them as decimal strings.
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

export async function runCli(argv: string[], readToken: () => string, fetcher: typeof fetch = fetch): Promise<string> {
  const { values, positionals } = parseCliArgs(argv);
  const [command, ...args] = positionals;
  if (values.help || command === "help" || argv.length === 0) {
    if (command === "help" && args.length > 1) {
      throw new Error("Use discord help [command].");
    }
    const topic = command === "help" ? args[0] : command;
    if (topic === undefined) return overview;
    const details = commands.get(topic);
    if (!details) {
      throw new Error(`Unknown command '${topic}'. Run discord --help for the command list.`);
    }
    return `${details.summary}\n\nUSAGE\n  discord ${details.syntax}\n\n${details.help}\n\n${commonHelp}`;
  }

  const definition = command === undefined ? undefined : commands.get(command);
  if (!definition) {
    throw new Error(command === undefined
      ? "Specify a command. Run discord --help for the command list."
      : `Unknown command '${command}'. Run discord --help for the command list.`);
  }

  const usageHint = `Use discord ${definition.syntax}. See discord ${command} --help.`;
  const run = definition.prepare({ values, args, usageHint });
  const api = createDiscordApi(readToken(), fetcher);
  return JSON.stringify(await run(api), null, 2);
}
