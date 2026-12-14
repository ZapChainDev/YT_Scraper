import type {
  ChannelWithEmails,
  EmailStatus,
  PipelineStatus,
} from "./database.types.js";

export type CreatorExportScope = "all" | "with_email" | "ready" | "filtered";
export type EmailAvailability = "all" | "with_email" | "without_email";

export type CreatorExportFilters = {
  scope: CreatorExportScope;
  search?: string;
  emailAvailability?: EmailAvailability;
  emailStatus?: EmailStatus;
  category?: string;
  pipelineStatus?: PipelineStatus;
};

function hasEmail(creator: ChannelWithEmails): boolean {
  return Boolean(creator.email) || creator.email_records.length > 0;
}

export function filterCreatorsForExport(
  creators: ChannelWithEmails[],
  filters: CreatorExportFilters,
): ChannelWithEmails[] {
  if (filters.scope === "all") return creators;
  if (filters.scope === "with_email") return creators.filter(hasEmail);
  if (filters.scope === "ready") {
    return creators.filter(
      (creator) => creator.pipeline_status === "ready_to_contact",
    );
  }

  const search = filters.search?.trim().toLocaleLowerCase();
  const category = filters.category?.trim().toLocaleLowerCase();
  return creators.filter((creator) => {
    if (
      search &&
      !creator.channel_name.toLocaleLowerCase().includes(search)
    ) {
      return false;
    }
    if (
      filters.emailAvailability === "with_email" &&
      !hasEmail(creator)
    ) {
      return false;
    }
    if (
      filters.emailAvailability === "without_email" &&
      hasEmail(creator)
    ) {
      return false;
    }
    if (filters.emailStatus && creator.email_status !== filters.emailStatus) {
      return false;
    }
    if (
      category &&
      creator.category?.trim().toLocaleLowerCase() !== category
    ) {
      return false;
    }
    if (
      filters.pipelineStatus &&
      creator.pipeline_status !== filters.pipelineStatus
    ) {
      return false;
    }
    return true;
  });
}

function csvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && /^[\t\r\n ]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function emailSource(creator: ChannelWithEmails, email: string): string {
  const record = creator.email_records.find(
    (item) => item.email.toLocaleLowerCase() === email.toLocaleLowerCase(),
  );
  if (!record) return "";
  return `${record.collection_method.replace(/_/g, " ")}: ${record.source_url}`;
}

export function buildCreatorsCsv(creators: ChannelWithEmails[]): string {
  const header = [
    "Channel Name",
    "YouTube URL",
    "Subscribers",
    "Email",
    "Email Source",
    "Category",
    "Outreach Status",
    "Notes",
  ];
  const rows = creators.map((creator) => {
    const email = creator.email?.trim() || creator.email_records[0]?.email || "";
    return [
      creator.channel_name,
      creator.channel_url,
      creator.subscriber_count,
      email,
      email ? emailSource(creator, email) : "",
      creator.category,
      creator.pipeline_status.replace(/_/g, " "),
      creator.notes,
    ];
  });
  return `\uFEFF${[header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n")}`;
}
