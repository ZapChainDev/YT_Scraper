import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/httpApp.js";
import { buildCreatorsCsv, filterCreatorsForExport } from "../src/csvExport.js";
import type {
  ChannelRow,
  ChannelWithEmails,
  ContactHistoryInsert,
  ContactHistoryRow,
  FollowUpItem,
  ScrapeJobRow,
} from "../src/database.types.js";

const ownerId = "8c53066a-91af-49c5-bcbc-9f9200301a90";
const channelId = "c754a84e-b742-4bdb-b281-eb43c0e337fb";
const accessKey = "local-test-access-key-that-is-at-least-32-characters";

function testCreator(): ChannelWithEmails {
  const now = new Date().toISOString();
  const youtubeChannelId = "UCabcdefghijklmnopqrstuv";
  return {
    id: channelId,
    owner_id: ownerId,
    youtube_channel_id: youtubeChannelId,
    channel_name: 'Haul "n" Road, LLC',
    channel_url: `https://www.youtube.com/channel/${youtubeChannelId}`,
    description: "Test channel",
    subscriber_count: 1250,
    view_count: 10_000,
    video_count: 100,
    country_code: "US",
    location_status: "US",
    email: "hello@example.com",
    email_status: "email_found",
    discovery_status: "discovered",
    pipeline_status: "ready_to_contact",
    category: "Owner Operator",
    notes: "Follow up, then send media kit.",
    first_discovered_at: now,
    last_seen_at: now,
    last_checked_at: null,
    created_at: now,
    updated_at: now,
    email_records: [
      {
        id: "email-record-1",
        owner_id: ownerId,
        channel_id: channelId,
        email: "hello@example.com",
        normalized_email: "hello@example.com",
        source_url: "https://haul.example/contact",
        collection_method: "linked_website",
        email_type: "public",
        created_at: now,
        last_seen_at: now,
      },
    ],
  };
}

function testContact(
  input: Pick<
    ContactHistoryInsert,
    | "contacted_at"
    | "contact_method"
    | "message_notes"
    | "reply_received"
    | "next_follow_up_at"
  >,
): ContactHistoryRow {
  return {
    ...input,
    id: "e772f2de-6c8c-4863-91a6-f68c0111b802",
    owner_id: ownerId,
    channel_id: channelId,
    created_at: new Date().toISOString(),
  };
}

test("CSV export quotes fields, includes email provenance, and applies filters", () => {
  const creator = testCreator();
  const csv = buildCreatorsCsv([creator]);

  assert.ok(csv.startsWith('\uFEFF"Channel Name","YouTube URL","Subscribers"'));
  assert.ok(csv.includes('"Haul ""n"" Road, LLC"'));
  assert.ok(csv.includes('"linked website: https://haul.example/contact"'));
  assert.ok(csv.includes('"Owner Operator"'));
  assert.ok(csv.includes('"ready to contact"'));

  const filtered = filterCreatorsForExport([creator], {
    scope: "filtered",
    search: "haul",
    emailAvailability: "with_email",
    category: "owner operator",
    pipelineStatus: "ready_to_contact",
  });
  assert.equal(filtered.length, 1);
  const noEmailCreator = {
    ...creator,
    id: "c287fc24-5627-4e31-b46d-73fb5fae7fc5",
    email: null,
    email_records: [],
    email_status: "not_found" as const,
  };
  assert.equal(
    filterCreatorsForExport([creator, noEmailCreator], {
      scope: "filtered",
      emailAvailability: "without_email",
    })[0]?.id,
    noEmailCreator.id,
  );
  assert.deepEqual(
    filterCreatorsForExport([creator], {
      scope: "filtered",
      emailAvailability: "without_email",
    }),
    [],
  );
  assert.equal(
    filterCreatorsForExport([creator], { scope: "ready" }).length,
    1,
  );
  assert.ok(
    buildCreatorsCsv([{ ...creator, notes: "=HYPERLINK(\"https://bad.example\")" }])
      .includes(`"'=HYPERLINK(""https://bad.example"")"`),
  );
});

test("protected outreach endpoints create history, list follow-ups, count replies, and export filters", async () => {
  const creator = testCreator();
  const nonMatchingCreator: ChannelWithEmails = {
    ...creator,
    id: "c287fc24-5627-4e31-b46d-73fb5fae7fc5",
    youtube_channel_id: "UCzyxwvutsrqponmlkjihgfe",
    channel_name: "Hotshot Logistics",
    channel_url: "https://www.youtube.com/channel/UCzyxwvutsrqponmlkjihgfe",
    email: null,
    email_status: "not_found",
    pipeline_status: "new_lead",
    category: "Hotshot",
    email_records: [],
  };
  const contactEntries: ContactHistoryRow[] = [];
  const job: ScrapeJobRow = {
    id: channelId,
    owner_id: ownerId,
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
  const server = createApp({
    accessKey,
    production: false,
    ownerId,
    channels: {
      listChannels: async () => [creator, nonMatchingCreator],
      createChannel: async () => creator,
      updateChannel: async () => creator,
    },
    emails: {
      collect: async () => ({ channel: creator, warnings: [] }),
      markManualVerificationRequired: async () => creator,
      addManualEmail: async () => creator,
    },
    jobs: {
      listJobs: async () => [],
      startSearch: async () => job,
      pause: async () => job,
      resume: async () => job,
      stop: async () => job,
    },
    contacts: {
      listContactHistory: async (_ownerId, requestedChannelId) =>
        contactEntries.filter((entry) => entry.channel_id === requestedChannelId),
      createContactHistory: async (_ownerId, requestedChannelId, input) => {
        const entry = {
          ...testContact(input),
          channel_id: requestedChannelId,
        };
        contactEntries.unshift(entry);
        return entry;
      },
      listFollowUps: async () =>
        contactEntries
          .filter((entry) => entry.next_follow_up_at !== null)
          .map(
            (entry): FollowUpItem => ({
              ...entry,
              channel_name: creator.channel_name,
              channel_url: creator.channel_url,
              email: creator.email,
            }),
          ),
      countRepliesReceived: async () =>
        contactEntries.filter((entry) => entry.reply_received).length,
    },
  }).listen(0);

  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessKey }),
    });
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);

    const payload = {
      contacted_at: "2026-12-15",
      contact_method: "email",
      message_notes: "Sent introduction, media kit requested.",
      reply_received: true,
      next_follow_up_at: "2026-12-18",
    };
    const created = await fetch(
      `${baseUrl}/api/channels/${channelId}/contact-history`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    assert.equal(created.status, 201);
    assert.equal((await created.json()).reply_received, true);

    const history = await fetch(
      `${baseUrl}/api/channels/${channelId}/contact-history`,
      { headers: { cookie } },
    );
    assert.equal((await history.json()).length, 1);

    const followUps = await fetch(`${baseUrl}/api/follow-ups`, {
      headers: { cookie },
    });
    assert.equal((await followUps.json()).length, 1);

    const stats = await fetch(`${baseUrl}/api/dashboard/stats`, {
      headers: { cookie },
    });
    assert.deepEqual(await stats.json(), { replies_received: 1 });

    const exportResponse = await fetch(
      `${baseUrl}/api/export/creators?scope=filtered&q=haul&availability=with_email&category=Owner%20Operator&pipelineStatus=ready_to_contact`,
      { headers: { cookie } },
    );
    assert.equal(exportResponse.status, 200);
    assert.match(
      exportResponse.headers.get("content-type") ?? "",
      /text\/csv/i,
    );
    const exportedCsv = await exportResponse.text();
    assert.ok(exportedCsv.includes("haul.example/contact"));
    assert.ok(exportedCsv.includes("Follow up, then send media kit."));
    assert.ok(!exportedCsv.includes("Hotshot Logistics"));

    const invalidContact = await fetch(
      `${baseUrl}/api/channels/${channelId}/contact-history`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ ...payload, contacted_at: "2026-02-30" }),
      },
    );
    assert.equal(invalidContact.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
