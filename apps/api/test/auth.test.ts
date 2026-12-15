import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/httpApp.js";
import {
  accessKeyMatches,
  createSessionToken,
  verifySessionToken,
} from "../src/security.js";
import type {
  ChannelRow,
  ChannelWithEmails,
  ContactHistoryInsert,
  ScrapeJobRow,
} from "../src/database.types.js";

const accessKey = "local-test-access-key-that-is-at-least-32-characters";

function testChannel(): ChannelRow {
  return {
    id: "c754a84e-b742-4bdb-b281-eb43c0e337fb",
    owner_id: "8c53066a-91af-49c5-bcbc-9f9200301a90",
    youtube_channel_id: "UCabcdefghijklmnopqrstuv",
    channel_name: "Test channel",
    channel_url: "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
    description: null,
    subscriber_count: null,
    view_count: null,
    video_count: null,
    country_code: null,
    location_status: "unknown",
    email: null,
    email_status: "not_checked",
    discovery_status: "discovered",
    pipeline_status: "new_lead",
    category: null,
    notes: null,
    first_discovered_at: new Date().toISOString(),
    last_seen_at: new Date().toISOString(),
    last_checked_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function testJob(): ScrapeJobRow {
  return {
    id: "c754a84e-b742-4bdb-b281-eb43c0e337fb",
    owner_id: "8c53066a-91af-49c5-bcbc-9f9200301a90",
    search_terms: ["owner operator"],
    status: "queued",
    worker_id: null,
    started_at: null,
    paused_at: null,
    completed_at: null,
    last_heartbeat_at: null,
    channels_discovered: 0,
    channels_processed: 0,
    error_message: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

test("access keys and signed sessions reject mismatches and expiration", () => {
  const now = 1_800_000_000_000;
  const token = createSessionToken(accessKey, now);

  assert.equal(accessKeyMatches(accessKey, accessKey), true);
  assert.equal(accessKeyMatches("incorrect key", accessKey), false);
  assert.equal(verifySessionToken(token, accessKey, now + 1000), true);
  assert.equal(verifySessionToken(token, "different server key", now + 1000), false);
  assert.equal(verifySessionToken(token, accessKey, now + 13 * 60 * 60 * 1000), false);
});

test("CRM endpoints require the access key and use an HTTP-only cookie", async () => {
  const job = testJob();
  const server = createApp({
    accessKey,
    production: true,
    ownerId: "8c53066a-91af-49c5-bcbc-9f9200301a90",
    channels: {
      listChannels: async () => [
        { ...testChannel(), email_records: [] },
      ] satisfies ChannelWithEmails[],
      createChannel: async () => testChannel(),
      updateChannel: async () => testChannel(),
    },
    emails: {
      collect: async () => ({
        channel: { ...testChannel(), email_records: [] },
        warnings: [],
      }),
      markManualVerificationRequired: async () => ({
        ...testChannel(),
        email_records: [],
      }),
      addManualEmail: async () => ({
        ...testChannel(),
        email_records: [],
      }),
    },
    jobs: {
      listJobs: async () => [],
      startSearch: async () => job,
      pause: async () => job,
      resume: async () => job,
      stop: async () => job,
    },
    contacts: {
      listContactHistory: async () => [],
      createContactHistory: async (
        _ownerId: string,
        channelId: string,
        entry: Pick<
          ContactHistoryInsert,
          | "contacted_at"
          | "contact_method"
          | "message_notes"
          | "reply_received"
          | "next_follow_up_at"
        >,
      ) => ({
        ...entry,
        id: "87a582e3-1d30-4d84-b00e-6da019cfbc8f",
        owner_id: "8c53066a-91af-49c5-bcbc-9f9200301a90",
        channel_id: channelId,
        created_at: new Date().toISOString(),
      }),
      listFollowUps: async () => [],
      countRepliesReceived: async () => 0,
    },
  }).listen(0);

  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const unauthenticated = await Promise.all([
      fetch(`${baseUrl}/api/channels`),
      fetch(`${baseUrl}/api/jobs`),
      fetch(`${baseUrl}/api/channels`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
      fetch(`${baseUrl}/api/jobs/c754a84e-b742-4bdb-b281-eb43c0e337fb/pause`, {
        method: "POST",
      }),
      fetch(`${baseUrl}/api/channels/c754a84e-b742-4bdb-b281-eb43c0e337fb/collect-emails`, {
        method: "POST",
      }),
      fetch(`${baseUrl}/api/channels/c754a84e-b742-4bdb-b281-eb43c0e337fb/email-verification`, {
        method: "POST",
      }),
      fetch(`${baseUrl}/api/channels/c754a84e-b742-4bdb-b281-eb43c0e337fb/emails`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@example.com" }),
      }),
      fetch(`${baseUrl}/api/follow-ups`),
      fetch(`${baseUrl}/api/dashboard/stats`),
      fetch(`${baseUrl}/api/export/creators?scope=all`),
      fetch(`${baseUrl}/api/channels/c754a84e-b742-4bdb-b281-eb43c0e337fb/contact-history`),
    ]);
    assert.ok(unauthenticated.every((response) => response.status === 401));

    const invalidLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessKey: "wrong" }),
    });
    assert.equal(invalidLogin.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessKey }),
    });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get("set-cookie");
    assert.ok(setCookie?.includes("HttpOnly"));
    assert.ok(setCookie?.includes("Secure"));
    assert.ok(setCookie?.includes("SameSite=Strict"));
    assert.ok(!setCookie?.includes(accessKey));
    const cookie = setCookie?.split(";")[0];
    assert.ok(cookie);

    const channels = await fetch(`${baseUrl}/api/channels`, {
      headers: { cookie },
    });
    assert.equal(channels.status, 200);
    assert.equal((await channels.json()).length, 1);

    const manualEmail = await fetch(
      `${baseUrl}/api/channels/c754a84e-b742-4bdb-b281-eb43c0e337fb/emails`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@example.com" }),
      },
    );
    assert.equal(manualEmail.status, 201);

    const jobs = await fetch(`${baseUrl}/api/jobs`);
    assert.equal(jobs.status, 401);

    const logout = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST" });
    assert.equal(logout.status, 200);
    assert.ok(logout.headers.get("set-cookie")?.includes("Expires=Thu, 01 Jan 1970"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
