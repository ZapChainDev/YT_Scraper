import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/database.types.js";
import { SupabaseRepository } from "../src/repository.js";

test("loads channel emails using bounded ID batches", async () => {
  const batchSizes: number[] = [];
  const db = createClient<Database>("http://localhost:54321", "test-key", {
    auth: { persistSession: false },
    global: {
      fetch: async (input) => {
        const requestUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const filter = new URL(requestUrl).searchParams.get("channel_id") ?? "";
        const match = filter.match(/^in\.\((.*)\)$/);
        assert.ok(match);
        batchSizes.push(match[1].split(",").length);
        return new Response("[]", {
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  });
  const repository = new SupabaseRepository(db);
  const channelIds = Array.from({ length: 546 }, (_, index) => `channel-${index}`);

  const emails = await repository.listChannelEmails("owner-id", channelIds);

  assert.deepEqual(batchSizes, [100, 100, 100, 100, 100, 46]);
  assert.deepEqual(emails, []);
});
