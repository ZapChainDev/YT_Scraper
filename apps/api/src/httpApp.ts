import express, {
  type ErrorRequestHandler,
  type Request,
  type Response,
} from "express";
import { z } from "zod";
import type { DiscoveryService } from "./discovery.js";
import { ServiceError } from "./discovery.js";
import type { EmailCollectionService } from "./emailCollection.js";
import {
  buildCreatorsCsv,
  filterCreatorsForExport,
} from "./csvExport.js";
import { RepositoryError, type SupabaseRepository } from "./repository.js";
import {
  accessKeyMatches,
  createSessionToken,
  extractSessionCookie,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  verifySessionToken,
} from "./security.js";

type ChannelService = Pick<
  SupabaseRepository,
  "listChannels" | "createChannel" | "updateChannel"
>;

type JobService = Pick<
  DiscoveryService,
  "listJobs" | "startSearch" | "pause" | "resume" | "stop"
>;

type EmailService = Pick<
  EmailCollectionService,
  "collect" | "markManualVerificationRequired" | "addManualEmail"
>;

type ContactService = Pick<
  SupabaseRepository,
  | "countRepliesReceived"
  | "createContactHistory"
  | "listContactHistory"
  | "listFollowUps"
>;

type HttpAppOptions = {
  accessKey: string;
  production: boolean;
  ownerId: string;
  channels: ChannelService;
  jobs: JobService;
  emails: EmailService;
  contacts: ContactService;
};

const emailStatuses = [
  "not_checked",
  "email_found",
  "manual_verification_required",
  "not_found",
  "needs_review",
] as const;

const pipelineStatuses = [
  "new_lead",
  "qualified",
  "ready_to_contact",
  "contacted",
  "replied",
  "interested",
  "follow_up",
  "not_interested",
  "disqualified",
] as const;

const dateOnlySchema = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid calendar date.");

const channelSchema = z.object({
  youtube_channel_id: z.string().trim().min(1).max(64),
  channel_name: z.string().trim().min(1).max(200),
  channel_url: z.string().url(),
  description: z.string().nullable(),
  subscriber_count: z.number().int().nonnegative().nullable(),
  view_count: z.number().int().nonnegative().nullable(),
  video_count: z.number().int().nonnegative().nullable(),
  country_code: z.string().length(2).nullable(),
  location_status: z.enum(["US", "non-US", "unknown"]),
  email: z.string().email().nullable(),
  email_status: z.enum(emailStatuses),
  pipeline_status: z.enum(pipelineStatuses),
  category: z.string().trim().max(100).nullable(),
  notes: z.string().nullable(),
});

const updateChannelSchema = channelSchema
  .omit({ youtube_channel_id: true })
  .partial();

const accessKeySchema = z.object({ accessKey: z.string().min(1) });
const searchSchema = z.object({ keyword: z.string().trim().min(1).max(150) });
const manualEmailSchema = z.object({
  email: z.string().trim().email().max(254),
});
const contactHistorySchema = z.object({
  contacted_at: dateOnlySchema,
  contact_method: z.string().trim().min(1).max(64),
  message_notes: z.string().max(5000).nullable().default(null),
  reply_received: z.boolean().default(false),
  next_follow_up_at: dateOnlySchema.nullable().default(null),
});
const exportQuerySchema = z.object({
  scope: z.enum(["all", "with_email", "ready", "filtered"]).default("all"),
  q: z.string().trim().max(200).optional(),
  availability: z.enum(["all", "with_email", "without_email"]).optional(),
  emailStatus: z.enum(emailStatuses).optional(),
  category: z.string().trim().max(100).optional(),
  pipelineStatus: z.enum(pipelineStatuses).optional(),
});
const idSchema = z.string().uuid();

function requestCookie(req: Request): string | null {
  return extractSessionCookie(req.headers.cookie);
}

function signatureIsValid(token: string, accessKey: string): boolean {
  return verifySessionToken(token, accessKey);
}

export function createApp(options: HttpAppOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const cookieOptions = {
    httpOnly: true,
    secure: options.production,
    sameSite: "strict" as const,
    path: "/",
  };

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

  app.post("/api/auth/login", (req, res) => {
    const body = accessKeySchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Enter the application access key." });
      return;
    }

    if (!accessKeyMatches(body.data.accessKey, options.accessKey)) {
      res.status(401).json({ error: "Invalid access key." });
      return;
    }

    res.cookie(
      SESSION_COOKIE_NAME,
      createSessionToken(options.accessKey),
      { ...cookieOptions, maxAge: SESSION_MAX_AGE_MS },
    );
    res.json({ authenticated: true });
  });

  app.post("/api/auth/logout", (_req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
    res.json({ authenticated: false });
  });

  app.use("/api", (req, res, next) => {
    const cookie = requestCookie(req);
    if (!cookie || !signatureIsValid(cookie, options.accessKey)) {
      res.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    next();
  });

  app.get("/api/auth/session", (_req, res) => {
    res.json({ authenticated: true });
  });

  app.get("/api/channels", async (_req, res) => {
    res.json(await options.channels.listChannels(options.ownerId));
  });

  app.get("/api/export/creators", async (req, res) => {
    const query = exportQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: "CSV export filters are invalid." });
      return;
    }

    const creators = await options.channels.listChannels(options.ownerId);
    const filtered = filterCreatorsForExport(creators, {
      scope: query.data.scope,
      search: query.data.q,
      emailAvailability: query.data.availability,
      emailStatus: query.data.emailStatus,
      category: query.data.category,
      pipelineStatus: query.data.pipelineStatus,
    });
    const filename = `truckerreach-creators-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buildCreatorsCsv(filtered));
  });

  app.get("/api/dashboard/stats", async (_req, res) => {
    const repliesReceived = await options.contacts.countRepliesReceived(
      options.ownerId,
    );
    res.json({ replies_received: repliesReceived });
  });

  app.get("/api/follow-ups", async (_req, res) => {
    res.json(await options.contacts.listFollowUps(options.ownerId));
  });

  app.post("/api/channels", async (req, res) => {
    const body = channelSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Channel details are invalid." });
      return;
    }
    const channel = await options.channels.createChannel(options.ownerId, body.data);
    res.status(201).json(channel);
  });

  app.patch("/api/channels/:id", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const body = updateChannelSchema.safeParse(req.body);
    if (!id.success || !body.success) {
      res.status(400).json({ error: "Channel update is invalid." });
      return;
    }
    const channel = await options.channels.updateChannel(
      options.ownerId,
      id.data,
      body.data,
    );
    if (!channel) {
      res.status(404).json({ error: "Creator not found." });
      return;
    }
    res.json(channel);
  });

  app.get("/api/channels/:id/contact-history", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Creator ID is invalid." });
      return;
    }
    res.json(
      await options.contacts.listContactHistory(options.ownerId, id.data),
    );
  });

  app.post("/api/channels/:id/contact-history", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const body = contactHistorySchema.safeParse(req.body);
    if (!id.success || !body.success) {
      res.status(400).json({ error: "Contact history details are invalid." });
      return;
    }
    const entry = await options.contacts.createContactHistory(
      options.ownerId,
      id.data,
      body.data,
    );
    if (!entry) {
      res.status(404).json({ error: "Creator not found." });
      return;
    }
    res.status(201).json(entry);
  });

  app.post("/api/channels/:id/collect-emails", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Creator ID is invalid." });
      return;
    }
    res.json(await options.emails.collect(options.ownerId, id.data));
  });

  app.post("/api/channels/:id/email-verification", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Creator ID is invalid." });
      return;
    }
    res.json(
      await options.emails.markManualVerificationRequired(
        options.ownerId,
        id.data,
      ),
    );
  });

  app.post("/api/channels/:id/emails", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const body = manualEmailSchema.safeParse(req.body);
    if (!id.success || !body.success) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    res.status(201).json(
      await options.emails.addManualEmail(options.ownerId, id.data, body.data.email),
    );
  });

  app.get("/api/jobs", async (_req, res) => {
    res.json(await options.jobs.listJobs());
  });

  app.post("/api/jobs", async (req, res) => {
    const body = searchSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Enter a search keyword." });
      return;
    }
    const job = await options.jobs.startSearch(body.data.keyword);
    res.status(201).json(job);
  });

  const jobAction = (operation: JobService["pause"]) =>
    async (req: Request, res: Response) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Search job ID is invalid." });
      return;
    }
    res.json(await operation.call(options.jobs, id.data));
  };

  app.post("/api/jobs/:id/pause", jobAction(options.jobs.pause));
  app.post("/api/jobs/:id/resume", jobAction(options.jobs.resume));
  app.post("/api/jobs/:id/stop", jobAction(options.jobs.stop));

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof RepositoryError && error.code === "23505") {
      res.status(409).json({ error: "A creator with that YouTube channel ID exists." });
      return;
    }
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    if (options.production) {
      console.error("Unhandled API error:", message);
      res.status(500).json({ error: "Internal server error." });
      return;
    }
    res.status(500).json({ error: message });
  };
  app.use(errorHandler);

  return app;
}
