import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Stack,
  TextField,
  Select,
  Typography,
  type SelectChangeEvent,
} from "@mui/material";
import { OpenInNewRounded } from "@mui/icons-material";
import type {
  ChannelRow,
  ChannelWithEmails,
  ContactHistory,
  ContactHistoryDraft,
  EmailStatus,
  PipelineStatus,
} from "../lib/database.types";

export type CreatorDraft = {
  youtube_channel_id: string;
  category: string | null;
  channel_name: string;
  channel_url: string;
  description: string | null;
  subscriber_count: number | null;
  view_count: number | null;
  video_count: number | null;
  country_code: string | null;
  location_status: ChannelRow["location_status"];
  email: string | null;
  email_status: EmailStatus;
  pipeline_status: PipelineStatus;
  notes: string | null;
};

type CreatorDialogProps = {
  open: boolean;
  creator: ChannelWithEmails | null;
  saving: boolean;
  emailBusy: boolean;
  emailError: string | null;
  emailNotice: string | null;
  contactHistory: ContactHistory[];
  contactLoading: boolean;
  contactBusy: boolean;
  contactError: string | null;
  error: string | null;
  onClose: () => void;
  onSave: (draft: CreatorDraft) => void;
  onCollectEmails: () => void;
  onQueueManualVerification: () => void;
  onAddManualEmail: (email: string) => Promise<boolean>;
  onAddContact: (entry: ContactHistoryDraft) => Promise<boolean>;
};

const pipelineStatuses: { value: PipelineStatus; label: string }[] = [
  { value: "new_lead", label: "New lead" },
  { value: "qualified", label: "Qualified" },
  { value: "ready_to_contact", label: "Ready to contact" },
  { value: "contacted", label: "Contacted" },
  { value: "replied", label: "Replied" },
  { value: "interested", label: "Interested" },
  { value: "follow_up", label: "Follow-up" },
  { value: "not_interested", label: "Not interested" },
  { value: "disqualified", label: "Disqualified" },
];

function localDateString() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

const emptyDraft: CreatorDraft = {
  youtube_channel_id: "",
  category: null,
  channel_name: "",
  channel_url: "",
  description: null,
  subscriber_count: null,
  view_count: null,
  video_count: null,
  country_code: null,
  location_status: "unknown",
  email: null,
  email_status: "not_checked",
  pipeline_status: "new_lead",
  notes: null,
};

function draftFromCreator(creator: ChannelRow | null): CreatorDraft {
  if (!creator) return emptyDraft;
  return {
    youtube_channel_id: creator.youtube_channel_id,
    category: creator.category,
    channel_name: creator.channel_name,
    channel_url: creator.channel_url,
    description: creator.description,
    subscriber_count: creator.subscriber_count,
    view_count: creator.view_count,
    video_count: creator.video_count,
    country_code: creator.country_code,
    location_status: creator.location_status,
    email: creator.email,
    email_status: creator.email_status,
    pipeline_status: creator.pipeline_status,
    notes: creator.notes,
  };
}

export function CreatorDialog({
  open,
  creator,
  saving,
  emailBusy,
  emailError,
  emailNotice,
  contactHistory,
  contactLoading,
  contactBusy,
  contactError,
  error,
  onClose,
  onSave,
  onCollectEmails,
  onQueueManualVerification,
  onAddManualEmail,
  onAddContact,
}: CreatorDialogProps) {
  const [draft, setDraft] = useState<CreatorDraft>(emptyDraft);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [manualEmail, setManualEmail] = useState("");
  const [contactedAt, setContactedAt] = useState(localDateString());
  const [contactMethod, setContactMethod] = useState("email");
  const [contactNotes, setContactNotes] = useState("");
  const [replyReceived, setReplyReceived] = useState(false);
  const [nextFollowUpAt, setNextFollowUpAt] = useState("");
  const creatorRef = useRef(creator);
  creatorRef.current = creator;
  const creatorId = creator?.id;

  useEffect(() => {
    if (open) {
      setDraft(draftFromCreator(creatorRef.current));
      setValidationError(null);
      setManualEmail("");
      setContactedAt(localDateString());
      setContactMethod("email");
      setContactNotes("");
      setReplyReceived(false);
      setNextFollowUpAt("");
    }
  }, [creatorId, open]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    if (!draft.channel_name.trim() || !draft.youtube_channel_id.trim()) {
      setValidationError("Channel name and YouTube channel ID are required.");
      return;
    }

    try {
      const channelUrl = new URL(draft.channel_url);
      if (channelUrl.protocol !== "https:" && channelUrl.protocol !== "http:") {
        throw new Error("Invalid URL protocol");
      }
    } catch {
      setValidationError("Enter a valid YouTube channel URL.");
      return;
    }

    if (
      draft.subscriber_count !== null &&
      (!Number.isFinite(draft.subscriber_count) || draft.subscriber_count < 0)
    ) {
      setValidationError("Subscriber count must be zero or greater.");
      return;
    }

    onSave({
      ...draft,
      youtube_channel_id: draft.youtube_channel_id.trim(),
      category: draft.category?.trim() || null,
      channel_name: draft.channel_name.trim(),
      channel_url: draft.channel_url.trim(),
      email: draft.email?.trim() || null,
      notes: draft.notes?.trim() || null,
    });
  };

  const setPipelineStatus = (event: SelectChangeEvent<PipelineStatus>) => {
    setDraft((current) => ({ ...current, pipeline_status: event.target.value }));
  };

  const saveManualEmail = async () => {
    const email = manualEmail.trim();
    if (!email) return;
    if (await onAddManualEmail(email)) setManualEmail("");
  };

  const recordContact = async () => {
    const saved = await onAddContact({
      contacted_at: contactedAt,
      contact_method: contactMethod,
      message_notes: contactNotes.trim() || null,
      reply_received: replyReceived,
      next_follow_up_at: nextFollowUpAt || null,
    });
    if (saved) {
      setContactNotes("");
      setReplyReceived(false);
      setNextFollowUpAt("");
    }
  };

  return (
    <Dialog fullWidth maxWidth="sm" onClose={onClose} open={open}>
      <form onSubmit={handleSubmit}>
        <DialogTitle>{creator ? "Creator details" : "Add creator"}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {(error || validationError) && (
              <Alert severity="error">{validationError ?? error}</Alert>
            )}
            <TextField
              autoFocus
              label="Channel name"
              onChange={(event) =>
                setDraft((current) => ({ ...current, channel_name: event.target.value }))
              }
              required
              value={draft.channel_name}
            />
            <TextField
              disabled={Boolean(creator)}
              label="YouTube channel ID"
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  youtube_channel_id: event.target.value,
                }))
              }
              required
              value={draft.youtube_channel_id}
            />
            <TextField
              label="YouTube URL"
              onChange={(event) =>
                setDraft((current) => ({ ...current, channel_url: event.target.value }))
              }
              required
              value={draft.channel_url}
            />
            <TextField
              label="Description"
              minRows={3}
              multiline
              onChange={(event) =>
                setDraft((current) => ({ ...current, description: event.target.value }))
              }
              value={draft.description ?? ""}
            />
            <TextField
              label="Creator category"
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  category: event.target.value,
                }))
              }
              placeholder="e.g. Owner Operator"
              value={draft.category ?? ""}
            />
            <TextField
              label="Subscribers"
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  subscriber_count:
                    event.target.value === "" ? null : Number(event.target.value),
                }))
              }
              slotProps={{ htmlInput: { min: 0 } }}
              type="number"
              value={draft.subscriber_count ?? ""}
            />
            {creator && (
              <Box className="creator-metadata">
                <Typography sx={{ fontWeight: 650 }} variant="subtitle2">
                  YouTube details
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  Total views: {creator.view_count?.toLocaleString() ?? "Not available"}
                  {" · "}
                  Videos: {creator.video_count?.toLocaleString() ?? "Not available"}
                  {" · "}
                  Location: {creator.location_status}
                  {creator.country_code ? ` (${creator.country_code})` : ""}
                  {" · "}
                  Discovered: {new Date(creator.first_discovered_at).toLocaleDateString()}
                </Typography>
              </Box>
            )}
            {creator && (
              <Box
                sx={{
                  p: 2,
                  display: "grid",
                  gap: 1.5,
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: 2,
                }}
              >
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: "center", justifyContent: "space-between" }}
                >
                  <Typography sx={{ fontWeight: 650 }}>Business email</Typography>
                  <Chip
                    color={
                      creator.email_status === "email_found"
                        ? "success"
                        : creator.email_status === "manual_verification_required" ||
                            creator.email_status === "needs_review"
                          ? "warning"
                          : "default"
                    }
                    label={creator.email_status
                      .split("_")
                      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
                      .join(" ")}
                    size="small"
                  />
                </Stack>
                <Typography color="text.secondary" variant="body2">
                  Checks public channel and recent video descriptions, then websites
                  linked from those descriptions. Hidden YouTube emails are never
                  accessed or verified automatically.
                </Typography>
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ flexWrap: "wrap" }}
                >
                  <Button
                    disabled={emailBusy}
                    onClick={onCollectEmails}
                    type="button"
                    variant="contained"
                  >
                    {emailBusy ? "Checking..." : "Check public sources"}
                  </Button>
                  {creator.email_status === "manual_verification_required" ? (
                    <Button
                      component="a"
                      href={creator.channel_url}
                      rel="noopener noreferrer"
                      target="_blank"
                      endIcon={<OpenInNewRounded />}
                    >
                      Open Channel
                    </Button>
                  ) : (
                    <Button
                      disabled={emailBusy}
                      onClick={onQueueManualVerification}
                      type="button"
                    >
                      Queue for manual verification
                    </Button>
                  )}
                </Stack>
                {emailError && <Alert severity="error">{emailError}</Alert>}
                {emailNotice && <Alert severity="info">{emailNotice}</Alert>}
                <Box sx={{ display: "grid", gap: 1 }}>
                  {creator.email_records.length === 0 ? (
                    <Typography color="text.secondary" variant="body2">
                      No email records saved.
                    </Typography>
                  ) : (
                    creator.email_records.map((record) => (
                      <Box
                        key={record.id}
                        sx={{
                          py: 1,
                          display: "grid",
                          gap: 0.5,
                          borderTop: "1px solid",
                          borderColor: "divider",
                        }}
                      >
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                          <Typography
                            component="a"
                            href={`mailto:${record.email}`}
                            sx={{ fontWeight: 600, color: "primary.main" }}
                            variant="body2"
                          >
                            {record.email}
                          </Typography>
                          <Chip
                            label={record.email_type === "public" ? "Public" : "Manual"}
                            size="small"
                            variant="outlined"
                          />
                        </Stack>
                        <Typography
                          color="text.secondary"
                          component="a"
                          href={record.source_url}
                          rel="noopener noreferrer"
                          target="_blank"
                          variant="caption"
                          sx={{ overflowWrap: "anywhere" }}
                        >
                          {record.collection_method.replace(/_/g, " ")} ·{" "}
                          {record.source_url}
                        </Typography>
                      </Box>
                    ))
                  )}
                </Box>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                  <TextField
                    fullWidth
                    label="Email revealed manually"
                    onChange={(event) => setManualEmail(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void saveManualEmail();
                      }
                    }}
                    type="email"
                    value={manualEmail}
                  />
                  <Button
                    disabled={emailBusy || !manualEmail.trim()}
                    onClick={() => void saveManualEmail()}
                    type="button"
                    variant="outlined"
                  >
                    Save manual email
                  </Button>
                </Stack>
              </Box>
            )}
            <FormControl fullWidth>
              <InputLabel id="pipeline-status-label">Outreach status</InputLabel>
              <Select
                label="Outreach status"
                labelId="pipeline-status-label"
                onChange={setPipelineStatus}
                value={draft.pipeline_status}
              >
                {pipelineStatuses.map((status) => (
                  <MenuItem key={status.value} value={status.value}>
                    {status.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Notes"
              minRows={3}
              multiline
              onChange={(event) =>
                setDraft((current) => ({ ...current, notes: event.target.value }))
              }
              value={draft.notes ?? ""}
            />
            {creator && (
              <Box
                sx={{
                  p: 2,
                  display: "grid",
                  gap: 1.5,
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: 2,
                }}
              >
                <Typography sx={{ fontWeight: 650 }} variant="subtitle1">
                  Contact history
                </Typography>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                  <TextField
                    fullWidth
                    label="Date contacted"
                    onChange={(event) => setContactedAt(event.target.value)}
                    slotProps={{ inputLabel: { shrink: true } }}
                    type="date"
                    value={contactedAt}
                  />
                  <FormControl fullWidth>
                    <InputLabel id="contact-method-label">Contact method</InputLabel>
                    <Select
                      label="Contact method"
                      labelId="contact-method-label"
                      onChange={(event) => setContactMethod(event.target.value)}
                      value={contactMethod}
                    >
                      <MenuItem value="email">Email</MenuItem>
                      <MenuItem value="phone">Phone</MenuItem>
                      <MenuItem value="social_media">Social media</MenuItem>
                      <MenuItem value="other">Other</MenuItem>
                    </Select>
                  </FormControl>
                </Stack>
                <TextField
                  label="Message or notes"
                  minRows={2}
                  multiline
                  onChange={(event) => setContactNotes(event.target.value)}
                  value={contactNotes}
                />
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  sx={{
                    alignItems: { xs: "stretch", sm: "center" },
                    justifyContent: "space-between",
                  }}
                >
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={replyReceived}
                        onChange={(event) => setReplyReceived(event.target.checked)}
                      />
                    }
                    label="Reply received"
                  />
                  <TextField
                    label="Next follow-up"
                    onChange={(event) => setNextFollowUpAt(event.target.value)}
                    slotProps={{ inputLabel: { shrink: true } }}
                    type="date"
                    value={nextFollowUpAt}
                  />
                </Stack>
                {contactError && <Alert severity="error">{contactError}</Alert>}
                <Button
                  disabled={contactBusy || !contactedAt || !contactMethod}
                  onClick={() => void recordContact()}
                  type="button"
                  variant="outlined"
                >
                  {contactBusy ? "Saving contact..." : "Record contact"}
                </Button>
                <Typography sx={{ fontWeight: 600 }} variant="body2">
                  Previous contacts
                </Typography>
                {contactLoading ? (
                  <Typography color="text.secondary" variant="body2">
                    Loading contact history...
                  </Typography>
                ) : contactHistory.length === 0 ? (
                  <Typography color="text.secondary" variant="body2">
                    No contact history recorded.
                  </Typography>
                ) : (
                  contactHistory.map((entry) => (
                    <Box
                      key={entry.id}
                      sx={{
                        pt: 1,
                        display: "grid",
                        gap: 0.5,
                        borderTop: "1px solid",
                        borderColor: "divider",
                      }}
                    >
                      <Typography sx={{ fontWeight: 600 }} variant="body2">
                        {entry.contacted_at} · {entry.contact_method.replace(/_/g, " ")}
                        {entry.reply_received ? " · Reply received" : ""}
                      </Typography>
                      {entry.message_notes && (
                        <Typography color="text.secondary" variant="body2">
                          {entry.message_notes}
                        </Typography>
                      )}
                      {entry.next_follow_up_at && (
                        <Typography color="text.secondary" variant="caption">
                          Follow up: {entry.next_follow_up_at}
                        </Typography>
                      )}
                    </Box>
                  ))
                )}
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving} type="submit" variant="contained">
            {saving ? "Saving..." : creator ? "Save changes" : "Add creator"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
