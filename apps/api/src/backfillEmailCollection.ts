import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { loadWorkerConfig } from "./config.js";
import { EmailCollectionService } from "./emailCollection.js";
import type { Database } from "./database.types.js";
import { SupabaseRepository } from "./repository.js";
import { YouTubeDataApi } from "./youtube.js";

dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });

const config = loadWorkerConfig();
const supabase = createClient<Database>(
  config.supabaseUrl,
  config.supabaseServiceRoleKey,
  {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  },
);
const repository = new SupabaseRepository(supabase);
const emailCollection = new EmailCollectionService(
  repository,
  new YouTubeDataApi(config.youtubeApiKey),
);

async function main(): Promise<void> {
  const skipCheckedSinceArgument = process.argv
    .find((argument) => argument.startsWith("--skip-checked-since="))
    ?.slice("--skip-checked-since=".length);
  const skipCheckedSince = skipCheckedSinceArgument
    ? Date.parse(skipCheckedSinceArgument)
    : null;
  if (skipCheckedSinceArgument && Number.isNaN(skipCheckedSince)) {
    throw new Error("The --skip-checked-since value must be a valid date.");
  }

  const channels = await repository.listChannels(config.ownerId);
  const pending = channels.filter(
    (channel) => {
      if (channel.email || channel.email_records.length > 0) return false;
      if (skipCheckedSince === null || !channel.last_checked_at) return true;
      const lastCheckedAt = Date.parse(channel.last_checked_at);
      return Number.isNaN(lastCheckedAt) || lastCheckedAt < skipCheckedSince;
    },
  );

  if (process.argv.includes("--dry-run")) {
    console.log(`Would check ${pending.length} existing channels without emails.`);
    return;
  }

  const concurrency = 3;
  console.log(
    `Checking public sources for ${pending.length} existing channels with concurrency ${concurrency}.`,
  );
  let emailsFound = 0;
  let failures = 0;
  let warnings = 0;
  let completed = 0;
  let nextIndex = 0;

  const checkNextChannel = async (): Promise<void> => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      const channel = pending[index];
      if (!channel) return;

      try {
        const result = await emailCollection.collect(config.ownerId, channel.id);
        if (result.channel.email_status === "email_found") emailsFound += 1;
        warnings += result.warnings.length;
      } catch (error) {
        failures += 1;
        console.error(
          `Email collection failed for channel ${channel.youtube_channel_id}:`,
          error instanceof Error ? error.message : "unknown error",
        );
      } finally {
        completed += 1;
        if (completed % 10 === 0 || completed === pending.length) {
          console.log(
            `${completed}/${pending.length} checked; ${emailsFound} channels with emails; ${failures} failures; ${warnings} website warnings.`,
          );
        }
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, pending.length) }, checkNextChannel),
  );

  console.log(
    `Backfill finished: ${pending.length} checked, ${emailsFound} channels with emails, ${failures} failures, ${warnings} website warnings.`,
  );
  if (failures > 0) process.exitCode = 1;
}

await main();
