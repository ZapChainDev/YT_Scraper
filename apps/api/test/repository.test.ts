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

test("loads channels beyond the Supabase row limit", async () => {
  const channelRanges: string[] = [];
  const channelRows = Array.from({ length: 1001 }, (_, index) => ({
    id: `channel-${index}`,
  }));
  const db = createClient<Database>("http://localhost:54321", "test-key", {
    auth: { persistSession: false },
    global: {
      fetch: async (input) => {
        const request = input instanceof Request ? input : new Request(input);
        const url = new URL(request.url);
        if (url.pathname.endsWith("/channels")) {
          const rangeHeader = request.headers.get("range");
          const [rangeStart, rangeEnd] = rangeHeader
            ? rangeHeader.split("-").map(Number)
            : [];
          const start =
            rangeStart ?? Number(url.searchParams.get("offset") ?? 0);
          const end =
            rangeEnd ??
            start + Number(url.searchParams.get("limit") ?? 1000) - 1;
          channelRanges.push(`${start}-${end}`);
          return new Response(
            JSON.stringify(channelRows.slice(start, end + 1)),
            {
              headers: {
                "Content-Type": "application/json",
                "Content-Range": `${start}-${Math.min(end, channelRows.length - 1)}/${channelRows.length}`,
              },
            },
          );
        }
        return new Response("[]", {
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  });
  const repository = new SupabaseRepository(db);

  const channels = await repository.listChannels("owner-id");

  assert.equal(channels.length, 1001);
  assert.deepEqual(channelRanges, ["0-999", "1000-1999"]);
});
