import { z } from "zod";

const databaseConfigSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_OWNER_ID: z.string().uuid(),
  YOUTUBE_API_KEY: z.string().min(1),
});

const apiConfigSchema = databaseConfigSchema.extend({
  APP_ACCESS_KEY: z.string().min(32),
  PORT: z.coerce.number().int().positive().default(3001),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

function parseConfig<T extends z.ZodType>(
  schema: T,
  environment: NodeJS.ProcessEnv,
  label: string,
): z.output<T> {
  const parsed = schema.safeParse(environment);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".")}: ${issue.message}`,
    );
    throw new Error(`Invalid ${label} configuration: ${issues.join("; ")}`);
  }
  return parsed.data;
}

export type ApiConfig = {
  accessKey: string;
  ownerId: string;
  port: number;
  production: boolean;
  supabaseServiceRoleKey: string;
  supabaseUrl: string;
  youtubeApiKey: string;
};

export function loadApiConfig(
  environment: NodeJS.ProcessEnv = process.env,
): ApiConfig {
  const config = parseConfig(apiConfigSchema, environment, "backend");
  return {
    accessKey: config.APP_ACCESS_KEY,
    ownerId: config.SUPABASE_OWNER_ID,
    port: config.PORT,
    production:
      config.NODE_ENV === "production" || environment.VERCEL === "1",
    supabaseServiceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY,
    supabaseUrl: config.SUPABASE_URL,
    youtubeApiKey: config.YOUTUBE_API_KEY,
  };
}

export type WorkerConfig = {
  ownerId: string;
  supabaseServiceRoleKey: string;
  supabaseUrl: string;
  youtubeApiKey: string;
};

export function loadWorkerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): WorkerConfig {
  const config = parseConfig(databaseConfigSchema, environment, "worker");
  return {
    ownerId: config.SUPABASE_OWNER_ID,
    supabaseServiceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY,
    supabaseUrl: config.SUPABASE_URL,
    youtubeApiKey: config.YOUTUBE_API_KEY,
  };
}
