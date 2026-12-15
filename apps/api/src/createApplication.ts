import { createClient } from "@supabase/supabase-js";
import { createApp } from "./httpApp.js";
import { DiscoveryService } from "./discovery.js";
import { EmailCollectionService } from "./emailCollection.js";
import type { ApiConfig } from "./config.js";
import type { Database } from "./database.types.js";
import { SupabaseRepository } from "./repository.js";
import { YouTubeDataApi } from "./youtube.js";

export function createApiApplication(config: ApiConfig) {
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
  const youtube = new YouTubeDataApi(config.youtubeApiKey);
  const discovery = new DiscoveryService(
    repository,
    youtube,
    config.ownerId,
    false,
  );
  const emailCollection = new EmailCollectionService(repository, youtube);

  return createApp({
    accessKey: config.accessKey,
    production: config.production,
    ownerId: config.ownerId,
    channels: repository,
    jobs: discovery,
    emails: emailCollection,
    contacts: repository,
  });
}
