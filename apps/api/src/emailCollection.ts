import type {
  ChannelEmailInsert,
  ChannelEmailRow,
  ChannelWithEmails,
  EmailStatus,
} from "./database.types.js";
import { ServiceError } from "./discovery.js";
import type { SupabaseRepository } from "./repository.js";
import {
  extractYouTubeDescriptionEmails,
  PublicWebsiteEmailCollector,
  type PublicEmailCandidate,
} from "./publicWebsite.js";
import type { YouTubeDataApi } from "./youtube.js";

type EmailRepository = Pick<
  SupabaseRepository,
  "getChannelWithEmails" | "saveChannelEmail" | "updateEmailStatus"
>;

type YouTubeEmailSourceProvider = Pick<YouTubeDataApi, "getPublicEmailSources">;

export class EmailCollectionService {
  constructor(
    private readonly repository: EmailRepository,
    private readonly youtube: YouTubeEmailSourceProvider,
    private readonly websites = new PublicWebsiteEmailCollector(),
  ) {}

  async collect(
    ownerId: string,
    channelId: string,
  ): Promise<{ channel: ChannelWithEmails; warnings: string[] }> {
    const channel = await this.requireChannel(ownerId, channelId);
    const sources = await this.youtube.getPublicEmailSources(
      channel.youtube_channel_id,
    );
    const websiteResult = await this.websites.collect(sources);
    const candidates = new Map<string, PublicEmailCandidate>();

    for (const candidate of [
      ...extractYouTubeDescriptionEmails(sources),
      ...websiteResult.emails,
    ]) {
      if (!candidates.has(candidate.email)) {
        candidates.set(candidate.email, candidate);
      }
    }

    const savedEmails: ChannelEmailRow[] = [];
    for (const candidate of [...candidates.values()].slice(0, 30)) {
      const email: ChannelEmailInsert = {
        owner_id: ownerId,
        channel_id: channel.id,
        email: candidate.email,
        normalized_email: candidate.email.toLowerCase(),
        source_url: candidate.sourceUrl,
        collection_method: candidate.collectionMethod,
        email_type: "public",
      };
      savedEmails.push(await this.repository.saveChannelEmail(email));
    }

    const primaryEmail = channel.email ?? savedEmails[0]?.email ?? null;
    const hasEmail =
      savedEmails.length > 0 || channel.email_records.length > 0 || Boolean(channel.email);
    const status: EmailStatus =
      channel.email_status === "manual_verification_required" &&
      candidates.size === 0
        ? "manual_verification_required"
        : hasEmail
          ? "email_found"
          : websiteResult.warnings.length > 0
            ? "needs_review"
            : "not_found";
    await this.repository.updateEmailStatus(
      ownerId,
      channelId,
      status,
      primaryEmail,
      true,
    );
    return {
      channel: await this.requireChannel(ownerId, channelId),
      warnings: websiteResult.warnings,
    };
  }

  async markManualVerificationRequired(
    ownerId: string,
    channelId: string,
  ): Promise<ChannelWithEmails> {
    await this.requireChannel(ownerId, channelId);
    await this.repository.updateEmailStatus(
      ownerId,
      channelId,
      "manual_verification_required",
      null,
      false,
    );
    return this.requireChannel(ownerId, channelId);
  }

  async addManualEmail(
    ownerId: string,
    channelId: string,
    emailAddress: string,
  ): Promise<ChannelWithEmails> {
    const channel = await this.requireChannel(ownerId, channelId);
    const email = emailAddress.trim().toLowerCase();
    const record: ChannelEmailInsert = {
      owner_id: ownerId,
      channel_id: channelId,
      email,
      normalized_email: email,
      source_url: channel.channel_url,
      collection_method: "manual_verification",
      email_type: "manual",
    };
    const saved = await this.repository.saveChannelEmail(record);
    await this.repository.updateEmailStatus(
      ownerId,
      channelId,
      "email_found",
      channel.email ?? saved.email,
      false,
    );
    return this.requireChannel(ownerId, channelId);
  }

  private async requireChannel(
    ownerId: string,
    channelId: string,
  ): Promise<ChannelWithEmails> {
    const channel = await this.repository.getChannelWithEmails(ownerId, channelId);
    if (!channel) throw new ServiceError("Creator not found.", 404);
    return channel;
  }
}
