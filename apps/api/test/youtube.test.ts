import assert from "node:assert/strict";
import { test } from "node:test";
import { YouTubeDataApi } from "../src/youtube.js";

test("searches official channel results and keeps only channels with a US country", async () => {
  const requests: string[] = [];
  const responses = [
    new Response(
      JSON.stringify({
        items: [
          { id: { channelId: "UCabcdefghijklmnopqrstuv" } },
          { id: { channelId: "UCabcdefghijklmnopqrstuv" } },
          { id: { channelId: "UCzyxwvutsrqponmlkjihgfe" } },
        ],
        nextPageToken: "page-two",
      }),
      { status: 200 },
    ),
    new Response(
      JSON.stringify({
        items: [
          {
            id: "UCabcdefghijklmnopqrstuv",
            snippet: {
              title: "Owner Operator Channel",
              description: "Public channel description",
              country: "US",
            },
            statistics: {
              subscriberCount: "1200",
              viewCount: "78000",
              videoCount: "42",
            },
          },
          {
            id: "UCzyxwvutsrqponmlkjihgfe",
            snippet: { title: "Unknown location channel" },
            statistics: {},
          },
          {
            id: "UCnonUSchannel00000000001",
            snippet: { title: "Non-US channel", country: "CA" },
            statistics: {},
          },
        ],
      }),
      { status: 200 },
    ),
  ];
  const api = new YouTubeDataApi("test-api-key", async (input) => {
    requests.push(String(input));
    const response = responses.shift();
    if (!response) throw new Error("Unexpected YouTube request.");
    return response;
  });

  const result = await api.searchChannels("Owner Operator", null);

  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[0]).searchParams.get("q"), "Owner Operator");
  assert.equal(new URL(requests[0]).searchParams.get("type"), "channel");
  assert.equal(result.nextPageToken, "page-two");
  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].subscriber_count, 1200);
  assert.equal(result.channels[0].view_count, 78000);
  assert.equal(result.channels[0].video_count, 42);
  assert.equal(result.channels[0].location_status, "US");
});

test("restarts from the first page when a saved YouTube page token expires", async () => {
  const requests: string[] = [];
  const responses = [
    new Response(
      JSON.stringify({
        error: { errors: [{ reason: "invalidPageToken" }] },
      }),
      { status: 400 },
    ),
    new Response(JSON.stringify({ items: [] }), { status: 200 }),
  ];
  const api = new YouTubeDataApi("test-api-key", async (input) => {
    requests.push(String(input));
    const response = responses.shift();
    if (!response) throw new Error("Unexpected YouTube request.");
    return response;
  });

  const result = await api.searchChannels("Owner Operator", "expired-token", 10);

  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[0]).searchParams.get("pageToken"), "expired-token");
  assert.equal(new URL(requests[1]).searchParams.has("pageToken"), false);
  assert.deepEqual(result, { channels: [], nextPageToken: null });
});

test("retries a temporary network failure", async () => {
  let requests = 0;
  const api = new YouTubeDataApi("test-api-key", async () => {
    requests += 1;
    if (requests === 1) throw new Error("Temporary network failure.");
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  });

  const result = await api.searchChannels("Owner Operator", null);

  assert.equal(requests, 2);
  assert.deepEqual(result, { channels: [], nextPageToken: null });
});

test("stops on an exhausted YouTube quota and reports that the job can be resumed later", async () => {
  let requests = 0;
  const api = new YouTubeDataApi("test-api-key", async () => {
    requests += 1;
    return new Response(
      JSON.stringify({
        error: { errors: [{ reason: "quotaExceeded" }] },
      }),
      { status: 403 },
    );
  });

  await assert.rejects(
    api.searchChannels("Owner Operator", null),
    /quota is exhausted/i,
  );
  assert.equal(requests, 1);
});

test("reads only public channel and recent video descriptions for email discovery", async () => {
  const requests: string[] = [];
  const responses = [
    new Response(
      JSON.stringify({
        items: [
          {
            snippet: { description: "Business: owner@example.com" },
            contentDetails: { relatedPlaylists: { uploads: "uploads-playlist" } },
          },
        ],
      }),
      { status: 200 },
    ),
    new Response(
      JSON.stringify({
        items: [
          {
            snippet: {
              description: "Inquiries: driver@example.com",
              resourceId: { videoId: "video-123" },
            },
          },
        ],
      }),
      { status: 200 },
    ),
  ];
  const api = new YouTubeDataApi("test-api-key", async (input) => {
    requests.push(String(input));
    const response = responses.shift();
    if (!response) throw new Error("Unexpected YouTube request.");
    return response;
  });

  const sources = await api.getPublicEmailSources("UCabcdefghijklmnopqrstuv");

  assert.equal(sources.length, 2);
  assert.equal(sources[0].collectionMethod, "youtube_channel_description");
  assert.equal(sources[1].sourceUrl, "https://www.youtube.com/watch?v=video-123");
  assert.equal(sources[1].collectionMethod, "youtube_video_description");
  assert.equal(new URL(requests[0]).searchParams.get("part"), "snippet,contentDetails");
  assert.equal(new URL(requests[1]).searchParams.get("maxResults"), "15");
});
