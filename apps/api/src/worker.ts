import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { loadWorkerConfig } from "./config.js";
import { DiscoveryService } from "./discovery.js";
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
const discovery = new DiscoveryService(
  repository,
  new YouTubeDataApi(config.youtubeApiKey),
  config.ownerId,
  false,
);

async function pollForWork(): Promise<void> {
  try {
    await discovery.recoverStaleJobs();
    await discovery.dispatchQueuedJobs();
  } catch (error) {
    console.error(
      "Scraper worker polling failed:",
      error instanceof Error ? error.message : "database error",
    );
  }
}

await pollForWork();
setInterval(() => void pollForWork(), 30_000);
console.log("TruckerReach local scraper worker is polling for queued jobs.");
