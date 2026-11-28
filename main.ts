#!/usr/bin/env node
import { loadEnvFile } from "node:process";
import { runCli } from "./src/cli.ts";

function readToken(): string {
  if (process.env.DISCORD_BOT_TOKEN === undefined) {
    try {
      loadEnvFile(new URL(".env", import.meta.url));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        throw error;
      }
    }
  }

  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error("Set DISCORD_BOT_TOKEN in the environment or in the .env beside the CLI.");
  }
  return token;
}

runCli(process.argv.slice(2), readToken)
  .then(output => console.log(output))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
