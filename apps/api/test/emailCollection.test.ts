import assert from "node:assert/strict";
import { test } from "node:test";
import { EmailCollectionService } from "../src/emailCollection.js";
import type {
  ChannelEmailInsert,
  ChannelEmailRow,
  ChannelWithEmails,
} from "../src/database.types.js";
import {
  extractPublicEmails,
  extractYouTubeDescriptionEmails,
  PublicWebsiteEmailCollector,
} from "../src/publicWebsite.js";
import type { YouTubeEmailSource } from "../src/youtube.js";

const ownerId = "8c53066a-91af-49c5-bcbc-9f9200301a90";
const channelId = "c754a84e-b742-4bdb-b281-eb43c0e337fb";

function testChannel(): ChannelWithEmails {
  return {
    id: channelId,
    owner_id: ownerId,
    youtube_channel_id: "UCabcdefghijklmnopqrstuv",
    channel_name: "Test channel",
    channel_url: "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
    description: "Public channel",
    subscriber_count: 100,
    view_count: 1000,
    video_count: 12,
    country_code: "US",
    location_status: "US",
    email: null,
    email_status: "not_checked",
    discovery_status: "discovered",
    pipeline_status: "new_lead",
    notes: null,
    first_discovered_at: new Date().toISOString(),
    last_seen_at: new Date().toISOString(),
    last_checked_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    email_records: [],
  };
}

test("extracts visible and mailto emails without decoding obfuscated addresses", () => {
  assert.deepEqual(
    extractPublicEmails(
      'Contact DRIVER@Example.com. <a href="mailto:sales@example.org">Email us</a>' +
        "<script>hidden@example.net; location='mailto:script@example.net'</script>" +
        " owner [at] example [dot] com",
    ),
    ["sales@example.org", "driver@example.com"],
  );
});

test("extracts linked website contact emails while respecting robots rules", async () => {
  const requested: string[] = [];
  const collector = new PublicWebsiteEmailCollector(async (url) => {
    requested.push(url);
    if (url.endsWith("/robots.txt")) {
      return {
        url,
        status: 200,
        contentType: "text/plain",
        body: "User-agent: *\nDisallow: /private",
      };
    }
    if (url === "https://creator.example/") {
      return {
        url,
        status: 200,
        contentType: "text/html",
        body: '<a href="/contact">Contact us</a>',
      };
    }
    return {
      url,
      status: 200,
      contentType: "text/html",
      body: "Business inquiries: contact@creator.example",
    };
  });

  const result = await collector.collect([
    {
      text: "More details: https://creator.example/",
      sourceUrl: "https://www.youtube.com/channel/UCtest",
      collectionMethod: "youtube_channel_description",
    },
  ]);

  assert.equal(result.emails.length, 1);
  assert.equal(result.emails[0].email, "contact@creator.example");
  assert.equal(result.emails[0].sourceUrl, "https://creator.example/contact");
  assert.equal(result.emails[0].collectionMethod, "linked_website");
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(requested, [
    "https://creator.example/robots.txt",
    "https://creator.example/",
    "https://creator.example/contact",
  ]);
});

test("deduplicates public emails and persists manual verification entries", async () => {
  let channel = testChannel();
  const stored = new Map<string, ChannelEmailRow>();
  const repository = {
    getChannelWithEmails: async (requestedOwner: string, requestedChannel: string) =>
      requestedOwner === ownerId && requestedChannel === channelId
        ? { ...channel, email_records: [...stored.values()] }
        : null,
    saveChannelEmail: async (
      input: ChannelEmailInsert,
    ): Promise<ChannelEmailRow> => {
      const key = input.normalized_email;
      const existing = stored.get(key);
      if (existing) return existing;
      const row: ChannelEmailRow = {
        ...input,
        id: `record-${stored.size + 1}`,
        created_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
      };
      stored.set(key, row);
      return row;
    },
    updateEmailStatus: async (
      _requestedOwner: string,
      _requestedChannel: string,
      status: ChannelWithEmails["email_status"],
      email: string | null,
    ) => {
      channel = {
        ...channel,
        email_status: status,
        email: email ?? channel.email,
      };
      return channel;
    },
  };
  let sources: YouTubeEmailSource[] = [
    {
      text: "Business: OWNER@EXAMPLE.COM",
      sourceUrl: channel.channel_url,
      collectionMethod: "youtube_channel_description",
    },
    {
      text: "Contact owner@example.com",
      sourceUrl: "https://www.youtube.com/watch?v=abc",
      collectionMethod: "youtube_video_description",
    },
  ];
  const youtube = { getPublicEmailSources: async () => sources };
  const service = new EmailCollectionService(
    repository,
    youtube,
    new PublicWebsiteEmailCollector(async (url) => ({
      url,
      status: 404,
      contentType: "text/plain",
      body: "",
    })),
  );

  const collected = await service.collect(ownerId, channelId);
  assert.equal(stored.size, 1);
  assert.equal(collected.channel.email_records[0].email, "owner@example.com");
  assert.equal(collected.channel.email_records[0].collection_method, "youtube_channel_description");
  assert.equal(collected.channel.email_records[0].email_type, "public");
  assert.equal(collected.channel.email_status, "email_found");

  await service.markManualVerificationRequired(ownerId, channelId);
  assert.equal(channel.email_status, "manual_verification_required");
  sources = [];
  const rescanned = await service.collect(ownerId, channelId);
  assert.equal(rescanned.channel.email_status, "manual_verification_required");

  const manual = await service.addManualEmail(ownerId, channelId, "Driver@Example.net");
  assert.equal(manual.email_status, "email_found");
  assert.equal(stored.size, 2);
  const manualRecord = stored.get("driver@example.net");
  assert.equal(manualRecord?.email_type, "manual");
  assert.equal(manualRecord?.collection_method, "manual_verification");
  assert.equal(manualRecord?.source_url, channel.channel_url);
});

test("deduplicates email matches across public descriptions", () => {
  const candidates = extractYouTubeDescriptionEmails([
    {
      text: "owner@example.com",
      sourceUrl: "https://www.youtube.com/channel/UCtest",
      collectionMethod: "youtube_channel_description",
    },
    {
      text: "OWNER@example.com",
      sourceUrl: "https://www.youtube.com/watch?v=abc",
      collectionMethod: "youtube_video_description",
    },
  ]);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].collectionMethod, "youtube_channel_description");
});
