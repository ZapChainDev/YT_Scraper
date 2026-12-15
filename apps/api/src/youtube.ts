export type DiscoveredChannel = {
  youtube_channel_id: string;
  channel_name: string;
  channel_url: string;
  description: string | null;
  subscriber_count: number | null;
  view_count: number | null;
  video_count: number | null;
  country_code: string | null;
  location_status: "US" | "non-US" | "unknown";
};

export type YouTubeEmailSource = {
  text: string;
  sourceUrl: string;
  collectionMethod:
    | "youtube_channel_description"
    | "youtube_video_description";
};

type YouTubeErrorPayload = {
  error?: {
    errors?: Array<{ reason?: string }>;
  };
};

type SearchPayload = {
  items?: Array<{ id?: { channelId?: string } }>;
  nextPageToken?: string;
};

type ChannelPayload = {
  items?: Array<{
    id: string;
    snippet?: {
      title?: string;
      description?: string;
      country?: string;
    };
    statistics?: {
      subscriberCount?: string;
      viewCount?: string;
      videoCount?: string;
    };
  }>;
};

type PublicEmailChannelPayload = {
  items?: Array<{
    snippet?: { description?: string };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
  }>;
};

type UploadsPayload = {
  items?: Array<{
    snippet?: {
      description?: string;
      resourceId?: { videoId?: string };
    };
  }>;
};

export class YouTubeApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly reason?: string,
  ) {
    super(message);
    this.name = "YouTubeApiError";
  }
}

function parseCount(value: string | undefined): number | null {
  if (value === undefined) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function quotaMessage(reason: string | undefined, status: number): string {
  if (reason === "invalidPageToken") {
    return "YouTube search checkpoint expired.";
  }
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
    return "YouTube API quota is exhausted. Try again after the quota resets.";
  }
  if (status === 429 || reason === "rateLimitExceeded" || reason === "userRateLimitExceeded") {
    return "YouTube API is rate-limiting requests. Resume the search later.";
  }
  return `YouTube Data API request failed (HTTP ${status}).`;
}

export class YouTubeDataApi {
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async searchChannels(
    keyword: string,
    pageToken: string | null,
    maxResults = 50,
  ): Promise<{ channels: DiscoveredChannel[]; nextPageToken: string | null }> {
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 50) {
      throw new YouTubeApiError("YouTube search page size must be from 1 to 50.");
    }
    const searchParams = new URLSearchParams({
      key: this.apiKey,
      part: "snippet",
      type: "channel",
      maxResults: String(maxResults),
      q: keyword,
    });
    if (pageToken) searchParams.set("pageToken", pageToken);

    let search: SearchPayload;
    try {
      search = await this.request<SearchPayload>(
        `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
      );
    } catch (error) {
      if (
        !pageToken ||
        !(error instanceof YouTubeApiError) ||
        error.reason !== "invalidPageToken"
      ) {
        throw error;
      }
      searchParams.delete("pageToken");
      search = await this.request<SearchPayload>(
        `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
      );
    }
    const channelIds = [
      ...new Set(
        (search.items ?? [])
          .map((item) => item.id?.channelId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    if (channelIds.length === 0) {
      return { channels: [], nextPageToken: search.nextPageToken ?? null };
    }

    const detailParams = new URLSearchParams({
      key: this.apiKey,
      part: "snippet,statistics",
      id: channelIds.join(","),
    });
    const details = await this.request<ChannelPayload>(
      `https://www.googleapis.com/youtube/v3/channels?${detailParams.toString()}`,
    );

    const channels = (details.items ?? []).flatMap((item) => {
      const channelName = item.snippet?.title;
      if (!channelName) return [];
      const countryCode = item.snippet?.country ?? null;
      return [
        {
          youtube_channel_id: item.id,
          channel_name: channelName,
          channel_url: `https://www.youtube.com/channel/${item.id}`,
          description: item.snippet?.description ?? null,
          subscriber_count: parseCount(item.statistics?.subscriberCount),
          view_count: parseCount(item.statistics?.viewCount),
          video_count: parseCount(item.statistics?.videoCount),
          country_code: countryCode,
          location_status:
            countryCode === "US" ? ("US" as const) : countryCode ? ("non-US" as const) : ("unknown" as const),
        },
      ];
    });

    return {
      channels: channels.filter((channel) => channel.location_status === "US"),
      nextPageToken: search.nextPageToken ?? null,
    };
  }

  async getPublicEmailSources(
    youtubeChannelId: string,
  ): Promise<YouTubeEmailSource[]> {
    const channelParams = new URLSearchParams({
      key: this.apiKey,
      part: "snippet,contentDetails",
      id: youtubeChannelId,
    });
    const channelPayload = await this.request<PublicEmailChannelPayload>(
      `https://www.googleapis.com/youtube/v3/channels?${channelParams.toString()}`,
    );
    const channel = channelPayload.items?.[0];
    if (!channel) throw new YouTubeApiError("YouTube channel was not found.", 404);

    const sources: YouTubeEmailSource[] = [];
    if (channel.snippet?.description) {
      sources.push({
        text: channel.snippet.description,
        sourceUrl: `https://www.youtube.com/channel/${youtubeChannelId}`,
        collectionMethod: "youtube_channel_description",
      });
    }

    const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPlaylistId) return sources;

    const playlistParams = new URLSearchParams({
      key: this.apiKey,
      part: "snippet",
      playlistId: uploadsPlaylistId,
      maxResults: "15",
    });
    const uploads = await this.request<UploadsPayload>(
      `https://www.googleapis.com/youtube/v3/playlistItems?${playlistParams.toString()}`,
    );
    for (const video of uploads.items ?? []) {
      const videoId = video.snippet?.resourceId?.videoId;
      const description = video.snippet?.description;
      if (!videoId || !description) continue;
      sources.push({
        text: description,
        sourceUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        collectionMethod: "youtube_video_description",
      });
    }
    return sources;
  }

  private async request<T>(url: string): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetcher(url, { signal: AbortSignal.timeout(15_000) });
      } catch {
        if (attempt === 2) {
          throw new YouTubeApiError("Could not reach the YouTube Data API.");
        }
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        continue;
      }

      if (response.ok) return (await response.json()) as T;

      let payload: YouTubeErrorPayload;
      try {
        payload = (await response.json()) as YouTubeErrorPayload;
      } catch {
        throw new YouTubeApiError(
          `YouTube Data API request failed (HTTP ${response.status}).`,
          response.status,
        );
      }
      const reason = payload.error?.errors?.[0]?.reason;
      const shouldRetry =
        response.status === 429 ||
        response.status >= 500 ||
        reason === "rateLimitExceeded" ||
        reason === "userRateLimitExceeded";

      if (shouldRetry && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        continue;
      }
      throw new YouTubeApiError(
        quotaMessage(reason, response.status),
        response.status,
        reason,
      );
    }

    throw new YouTubeApiError("YouTube Data API request failed.");
  }
}
