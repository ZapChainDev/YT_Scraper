import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  CssBaseline,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  ThemeProvider,
  Tooltip,
  Typography,
  createTheme,
} from "@mui/material";
import {
  AddRounded,
  Groups2Outlined,
  LogoutRounded,
  OpenInNewRounded,
  PauseRounded,
  PlayArrowRounded,
  RefreshRounded,
  SearchRounded,
  StopRounded,
} from "@mui/icons-material";
import { AccessKeyForm } from "./components/AccessKeyForm";
import { CreatorDialog, type CreatorDraft } from "./components/CreatorDialog";
import type {
  ChannelRow,
  ChannelWithEmails,
  ContactHistory,
  ContactHistoryDraft,
  EmailStatus,
  FollowUpItem,
  PipelineStatus,
} from "./lib/database.types";
import { ApiError, apiRequest } from "./lib/api";
import "./App.css";

type JobStatus =
  | "draft"
  | "queued"
  | "running"
  | "pause_requested"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

type ExportScope = "all" | "with_email" | "ready" | "filtered";
type EmailAvailability = "all" | "with_email" | "without_email";

type ScrapeJob = {
  id: string;
  search_terms: string[];
  status: JobStatus;
  channels_discovered: number;
  channels_processed: number;
  error_message: string | null;
  created_at: string;
  search_progress: Array<{
    search_term: string;
    pages_processed: number;
    items_processed: number;
    next_page_token: string | null;
    last_checkpoint_at: string | null;
  }>;
  activity: Array<{
    id: string;
    event_type:
      | "discovered"
      | "skipped"
      | "failed"
      | "batch_completed"
      | "job_started"
      | "job_paused"
      | "job_stopped"
      | "job_resumed"
      | "worker_stale";
    message: string;
    created_at: string;
  }>;
};

const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: "#275D50" },
    background: { default: "#F4F7F6", paper: "#FFFFFF" },
    text: { primary: "#172A26", secondary: "#64736F" },
    success: { main: "#27805D" },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: 'Inter, "Segoe UI", Arial, sans-serif',
    button: { textTransform: "none", fontWeight: 650 },
  },
});

const starterKeywords = [
  "Trucking YouTuber USA",
  "Owner Operator",
  "Truck Driver Vlog",
  "CDL Truck Driver",
  "Life on the Road Trucking",
  "Hotshot Trucking",
];

const emailFilters: { value: EmailStatus | "all"; label: string }[] = [
  { value: "all", label: "All email statuses" },
  { value: "not_checked", label: "Not checked" },
  { value: "email_found", label: "Email found" },
  { value: "manual_verification_required", label: "Manual verification required" },
  { value: "not_found", label: "Not found" },
  { value: "needs_review", label: "Needs review" },
];

const availabilityFilters: { value: EmailAvailability; label: string }[] = [
  { value: "all", label: "Any email availability" },
  { value: "with_email", label: "Has an email" },
  { value: "without_email", label: "No email" },
];

const pipelineFilters: { value: PipelineStatus | "all"; label: string }[] = [
  { value: "all", label: "All outreach statuses" },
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

function displayStatus(status: string) {
  return status
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function emailColor(status: EmailStatus) {
  if (status === "email_found") return "success";
  if (status === "manual_verification_required" || status === "needs_review") {
    return "warning";
  }
  return "default";
}

function pipelineColor(status: PipelineStatus) {
  if (status === "replied" || status === "interested") return "success";
  if (status === "follow_up") return "warning";
  if (status === "contacted") return "primary";
  if (status === "qualified" || status === "ready_to_contact") return "info";
  return "default";
}

function jobColor(status: JobStatus) {
  if (status === "completed") return "success";
  if (status === "running") return "primary";
  if (status === "paused" || status === "pause_requested") return "warning";
  if (status === "failed") return "error";
  return "default";
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request failed.";
}

function localDateString() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function creatorHasEmail(creator: ChannelWithEmails) {
  return Boolean(creator.email) || creator.email_records.length > 0;
}

function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [creators, setCreators] = useState<ChannelWithEmails[]>([]);
  const [jobs, setJobs] = useState<ScrapeJob[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpItem[]>([]);
  const [replyCount, setReplyCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [keyword, setKeyword] = useState("");
  const [startingSearch, setStartingSearch] = useState(false);
  const [actionJobId, setActionJobId] = useState<string | null>(null);
  const [emailFilter, setEmailFilter] = useState<EmailStatus | "all">("all");
  const [emailAvailabilityFilter, setEmailAvailabilityFilter] =
    useState<EmailAvailability>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [pipelineFilter, setPipelineFilter] = useState<PipelineStatus | "all">("all");
  const [exportChoice, setExportChoice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCreator, setEditingCreator] = useState<ChannelWithEmails | null>(null);
  const [contactHistory, setContactHistory] = useState<ContactHistory[]>([]);
  const [contactLoading, setContactLoading] = useState(false);
  const [contactBusy, setContactBusy] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ authenticated: boolean }>("/api/auth/session")
      .then(() => {
        if (active) setAuthenticated(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (!(error instanceof ApiError && error.status === 401)) {
          setAuthError(getErrorMessage(error));
        }
        setAuthenticated(false);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!authenticated) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [nextCreators, nextJobs, nextFollowUps, stats] = await Promise.all([
        apiRequest<ChannelWithEmails[]>("/api/channels"),
        apiRequest<ScrapeJob[]>("/api/jobs"),
        apiRequest<FollowUpItem[]>("/api/follow-ups"),
        apiRequest<{ replies_received: number }>("/api/dashboard/stats"),
      ]);
      setCreators(nextCreators);
      setJobs(nextJobs);
      setFollowUps(nextFollowUps);
      setReplyCount(stats.replies_received);
    } catch (error) {
      setLoadError(getErrorMessage(error));
      if (error instanceof ApiError && error.status === 401) {
        setAuthenticated(false);
      }
    } finally {
      setLoading(false);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated) return;
    void refreshData();
    const timer = window.setInterval(() => void refreshData(), 5000);
    return () => window.clearInterval(timer);
  }, [authenticated, refreshData]);

  const editingCreatorId = editingCreator?.id;
  useEffect(() => {
    if (!authenticated || !dialogOpen || !editingCreatorId) {
      setContactHistory([]);
      setContactLoading(false);
      return;
    }

    let active = true;
    setContactLoading(true);
    setContactError(null);
    apiRequest<ContactHistory[]>(
      `/api/channels/${editingCreatorId}/contact-history`,
    )
      .then((entries) => {
        if (active) setContactHistory(entries);
      })
      .catch((error: unknown) => {
        if (active) setContactError(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setContactLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authenticated, dialogOpen, editingCreatorId]);

  const login = async (accessKey: string): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await apiRequest<{ authenticated: boolean }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ accessKey }),
      });
      setAuthenticated(true);
      return true;
    } catch (error) {
      setAuthError(getErrorMessage(error));
      return false;
    } finally {
      setAuthBusy(false);
    }
  };

  const logout = async () => {
    try {
      await apiRequest<{ authenticated: boolean }>("/api/auth/logout", {
        method: "POST",
      });
      setAuthenticated(false);
      setCreators([]);
      setJobs([]);
      setFollowUps([]);
      setReplyCount(0);
      setContactHistory([]);
      setAuthError(null);
    } catch (error) {
      setLoadError(getErrorMessage(error));
    }
  };

  const startSearch = async () => {
    const searchTerm = keyword.trim();
    if (!searchTerm) return;
    setStartingSearch(true);
    setLoadError(null);
    try {
      await apiRequest<ScrapeJob>("/api/jobs", {
        method: "POST",
        body: JSON.stringify({ keyword: searchTerm }),
      });
      setKeyword("");
      await refreshData();
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setStartingSearch(false);
    }
  };

  const changeJobStatus = async (
    jobId: string,
    action: "pause" | "resume" | "stop",
  ) => {
    setActionJobId(jobId);
    setLoadError(null);
    try {
      await apiRequest<ScrapeJob>(`/api/jobs/${jobId}/${action}`, {
        method: "POST",
      });
      await refreshData();
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setActionJobId(null);
    }
  };

  const saveCreator = async (draft: CreatorDraft) => {
    setSaving(true);
    setSaveError(null);
    const creatorUpdates = { ...draft };
    Reflect.deleteProperty(creatorUpdates, "email");
    Reflect.deleteProperty(creatorUpdates, "email_status");
    const requestBody = JSON.stringify(editingCreator ? creatorUpdates : draft);
    try {
      if (editingCreator) {
        await apiRequest<ChannelRow>(`/api/channels/${editingCreator.id}`, {
          method: "PATCH",
          body: requestBody,
        });
      } else {
        await apiRequest<ChannelRow>("/api/channels", {
          method: "POST",
          body: requestBody,
        });
      }
      setDialogOpen(false);
      await refreshData();
    } catch (error) {
      setSaveError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const updateEmailCreator = async (creator: ChannelWithEmails) => {
    setEditingCreator(creator);
    setCreators((current) =>
      current.map((item) => (item.id === creator.id ? creator : item)),
    );
    await refreshData();
  };

  const collectEmails = async () => {
    if (!editingCreator) return;
    setEmailBusy(true);
    setEmailError(null);
    setEmailNotice(null);
    try {
      const result = await apiRequest<{
        channel: ChannelWithEmails;
        warnings: string[];
      }>(`/api/channels/${editingCreator.id}/collect-emails`, {
        method: "POST",
      });
      await updateEmailCreator(result.channel);
      setEmailNotice(
        result.warnings.length > 0
          ? `Public sources checked. Some websites need review: ${result.warnings.join(" ")}`
          : "Public channel, video, and linked website descriptions checked.",
      );
    } catch (error) {
      setEmailError(getErrorMessage(error));
    } finally {
      setEmailBusy(false);
    }
  };

  const queueManualVerification = async () => {
    if (!editingCreator) return;
    setEmailBusy(true);
    setEmailError(null);
    setEmailNotice(null);
    try {
      const creator = await apiRequest<ChannelWithEmails>(
        `/api/channels/${editingCreator.id}/email-verification`,
        { method: "POST" },
      );
      await updateEmailCreator(creator);
      setEmailNotice("Added to the manual verification queue.");
    } catch (error) {
      setEmailError(getErrorMessage(error));
    } finally {
      setEmailBusy(false);
    }
  };

  const addManualEmail = async (email: string): Promise<boolean> => {
    if (!editingCreator) return false;
    setEmailBusy(true);
    setEmailError(null);
    setEmailNotice(null);
    const alreadySaved = editingCreator.email_records.some(
      (record) => record.normalized_email === email.trim().toLowerCase(),
    );
    try {
      const creator = await apiRequest<ChannelWithEmails>(
        `/api/channels/${editingCreator.id}/emails`,
        {
          method: "POST",
          body: JSON.stringify({ email }),
        },
      );
      await updateEmailCreator(creator);
      setEmailNotice(
        alreadySaved ? "That email was already saved." : "Manual email saved.",
      );
      return true;
    } catch (error) {
      setEmailError(getErrorMessage(error));
      return false;
    } finally {
      setEmailBusy(false);
    }
  };

  const addContactHistory = async (
    entry: ContactHistoryDraft,
  ): Promise<boolean> => {
    if (!editingCreatorId) return false;
    setContactBusy(true);
    setContactError(null);
    try {
      const saved = await apiRequest<ContactHistory>(
        `/api/channels/${editingCreatorId}/contact-history`,
        {
          method: "POST",
          body: JSON.stringify(entry),
        },
      );
      setContactHistory((current) =>
        [saved, ...current].sort((a, b) =>
          b.contacted_at.localeCompare(a.contacted_at),
        ),
      );
      await refreshData();
      return true;
    } catch (error) {
      setContactError(getErrorMessage(error));
      return false;
    } finally {
      setContactBusy(false);
    }
  };

  const exportCreators = async (scope: ExportScope) => {
    setExporting(true);
    setLoadError(null);
    const parameters = new URLSearchParams({ scope });
    if (scope === "filtered") {
      if (search.trim()) parameters.set("q", search.trim());
      if (emailAvailabilityFilter !== "all") {
        parameters.set("availability", emailAvailabilityFilter);
      }
      if (emailFilter !== "all") parameters.set("emailStatus", emailFilter);
      if (categoryFilter !== "all") parameters.set("category", categoryFilter);
      if (pipelineFilter !== "all") {
        parameters.set("pipelineStatus", pipelineFilter);
      }
    }

    try {
      const response = await fetch(`/api/export/creators?${parameters}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        const result = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new ApiError(
          result.error ?? `CSV export failed (${response.status}).`,
          response.status,
        );
      }

      const blob = await response.blob();
      const filename =
        response.headers
          .get("content-disposition")
          ?.match(/filename="([^"]+)"/i)?.[1] ??
        "truckerreach-creators.csv";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setLoadError(getErrorMessage(error));
      if (error instanceof ApiError && error.status === 401) {
        setAuthenticated(false);
      }
    } finally {
      setExporting(false);
    }
  };

  const filteredCreators = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return creators.filter((creator) => {
      const matchesName = creator.channel_name
        .toLocaleLowerCase()
        .includes(normalizedSearch);
      const matchesEmail =
        emailFilter === "all" || creator.email_status === emailFilter;
      const matchesAvailability =
        emailAvailabilityFilter === "all" ||
        (emailAvailabilityFilter === "with_email" && creatorHasEmail(creator)) ||
        (emailAvailabilityFilter === "without_email" && !creatorHasEmail(creator));
      const matchesCategory =
        categoryFilter === "all" ||
        creator.category?.trim().toLocaleLowerCase() ===
          categoryFilter.toLocaleLowerCase();
      const matchesPipeline =
        pipelineFilter === "all" || creator.pipeline_status === pipelineFilter;
      return (
        matchesName &&
        matchesEmail &&
        matchesAvailability &&
        matchesCategory &&
        matchesPipeline
      );
    });
  }, [
    creators,
    emailAvailabilityFilter,
    emailFilter,
    categoryFilter,
    pipelineFilter,
    search,
  ]);

  useEffect(() => {
    setPage(0);
  }, [
    categoryFilter,
    emailAvailabilityFilter,
    emailFilter,
    pipelineFilter,
    search,
  ]);

  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(filteredCreators.length / rowsPerPage) - 1),
  );
  const paginatedCreators = filteredCreators.slice(
    currentPage * rowsPerPage,
    (currentPage + 1) * rowsPerPage,
  );

  const categories = useMemo(
    () =>
      [
        ...new Set(
          creators
            .map((creator) => creator.category?.trim())
            .filter((category): category is string => Boolean(category)),
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [creators],
  );

  const today = localDateString();
  const overdueFollowUps = followUps.filter(
    (item) => item.next_follow_up_at !== null && item.next_follow_up_at < today,
  );
  const dueTodayFollowUps = followUps.filter(
    (item) => item.next_follow_up_at === today,
  );
  const upcomingFollowUps = followUps.filter(
    (item) => item.next_follow_up_at !== null && item.next_follow_up_at > today,
  );
  const followUpGroups = [
    { label: "Overdue", items: overdueFollowUps },
    { label: "Due today", items: dueTodayFollowUps },
    { label: "Upcoming", items: upcomingFollowUps },
  ];

  const openNewCreator = () => {
    setEditingCreator(null);
    setSaveError(null);
    setContactHistory([]);
    setDialogOpen(true);
  };

  const openCreator = (creator: ChannelWithEmails) => {
    setEditingCreator(creator);
    setSaveError(null);
    setEmailError(null);
    setEmailNotice(null);
    setContactHistory([]);
    setDialogOpen(true);
  };

  const summary = [
    { label: "Total creators", value: creators.length, icon: <Groups2Outlined /> },
    {
      label: "Emails collected",
      value: creators.reduce(
        (total, creator) =>
          total +
          (creator.email_records.length > 0
            ? creator.email_records.length
            : creator.email
              ? 1
              : 0),
        0,
      ),
      icon: <span className="summary-at">@</span>,
    },
    {
      label: "Ready to contact",
      value: creators.filter(
        (creator) => creator.pipeline_status === "ready_to_contact",
      ).length,
      icon: <span className="summary-new">→</span>,
    },
    {
      label: "Contacted",
      value: creators.filter((creator) => creator.pipeline_status === "contacted")
        .length,
      icon: <span className="summary-check">✓</span>,
    },
    {
      label: "Replies received",
      value: replyCount,
      icon: <span className="summary-check">↩</span>,
    },
  ];

  if (!authReady) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <Box className="loading-shell">
          <CircularProgress />
        </Box>
      </ThemeProvider>
    );
  }

  if (!authenticated) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <AccessKeyForm busy={authBusy} error={authError} onSubmit={login} />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box className="app-shell">
        <header className="topbar">
          <Box className="brand-lockup">
            <Box className="brand-mark">T</Box>
            <Typography sx={{ fontWeight: 750 }} variant="h6">
              TruckerReach <span className="brand-suffix">CRM</span>
            </Typography>
          </Box>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Typography color="text.secondary" variant="body2">
              Private workspace
            </Typography>
            <Tooltip title="Log out">
              <IconButton aria-label="Log out" onClick={logout} size="small">
                <LogoutRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        </header>

        <Box component="main" className="dashboard-content">
          <Box className="page-heading">
            <Box>
              <Typography color="text.secondary" sx={{ fontWeight: 600 }} variant="overline">
                CREATOR CRM
              </Typography>
              <Typography component="h1" sx={{ fontWeight: 760 }} variant="h4">
                Creator overview
              </Typography>
              <Typography color="text.secondary" sx={{ mt: 0.75 }}>
                Keep your trucking creator relationships moving.
              </Typography>
            </Box>
            <Button
              onClick={openNewCreator}
              startIcon={<AddRounded />}
              variant="contained"
            >
              Add creator
            </Button>
          </Box>

          <Box className="summary-grid">
            {summary.map((card) => (
              <Paper className="summary-card" elevation={0} key={card.label}>
                <Box className="summary-card-top">
                  <Typography color="text.secondary" variant="body2">
                    {card.label}
                  </Typography>
                  <Box className="summary-icon">{card.icon}</Box>
                </Box>
                <Typography className="summary-value" variant="h4">
                  {card.value.toLocaleString()}
                </Typography>
              </Paper>
            ))}
          </Box>

          <Paper className="followups-panel" elevation={0}>
            <Box className="panel-heading">
              <Box>
                <Typography sx={{ fontWeight: 700 }} variant="h6">
                  Follow-ups
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  Keep scheduled creator outreach on track.
                </Typography>
              </Box>
            </Box>
            <Box className="follow-up-groups">
              {followUpGroups.map((group) => (
                <Box className="follow-up-group" key={group.label}>
                  <Typography sx={{ fontWeight: 650 }} variant="subtitle2">
                    {group.label} ({group.items.length})
                  </Typography>
                  {group.items.length === 0 ? (
                    <Typography color="text.secondary" variant="body2">
                      Nothing scheduled.
                    </Typography>
                  ) : (
                    group.items.map((item) => (
                      <Box className="follow-up-item" key={item.id}>
                        <Button
                          onClick={() => {
                            const creator = creators.find(
                              (candidate) => candidate.id === item.channel_id,
                            );
                            if (creator) openCreator(creator);
                          }}
                          size="small"
                        >
                          {item.channel_name}
                        </Button>
                        <Typography color="text.secondary" variant="caption">
                          {item.next_follow_up_at}
                          {item.message_notes ? ` · ${item.message_notes}` : ""}
                        </Typography>
                      </Box>
                    ))
                  )}
                </Box>
              ))}
            </Box>
          </Paper>

          <Paper className="discovery-panel" elevation={0}>
            <Box className="panel-heading">
              <Box>
                <Typography sx={{ fontWeight: 700 }} variant="h6">
                  YouTube discovery
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  Searches use the official YouTube Data API and checkpoint each processed page.
                </Typography>
              </Box>
            </Box>
            <Box className="search-controls">
              <TextField
                fullWidth
                label="Search trucking creators"
                onChange={(event) => setKeyword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void startSearch();
                }}
                placeholder="Enter a keyword or phrase"
                value={keyword}
              />
              <Button
                disabled={startingSearch || !keyword.trim()}
                onClick={() => void startSearch()}
                variant="contained"
              >
                {startingSearch ? "Searching..." : "Start Search"}
              </Button>
            </Box>
            <Box className="keyword-chips">
              {starterKeywords.map((starter) => (
                <Chip
                  clickable
                  key={starter}
                  label={starter}
                  onClick={() => setKeyword(starter)}
                  variant="outlined"
                />
              ))}
            </Box>

            {jobs.length > 0 && (
              <Box className="job-list">
                {jobs.map((job) => {
                  const progress = job.search_progress[0];
                  const pendingAction = actionJobId === job.id;
                  return (
                    <Box className="job-row" key={job.id}>
                      <Box className="job-summary">
                        <Typography sx={{ fontWeight: 650 }}>
                          {job.search_terms[0] ?? "Search"}
                        </Typography>
                        <Typography color="text.secondary" variant="body2">
                          {job.channels_discovered} new · {progress?.pages_processed ?? 0}{" "}
                          page{progress?.pages_processed === 1 ? "" : "s"} ·{" "}
                          {progress?.items_processed ?? 0} processed
                          {progress?.last_checkpoint_at
                            ? ` · Saved ${new Date(progress.last_checkpoint_at).toLocaleString()}`
                            : ""}
                        </Typography>
                        {job.error_message && (
                          <Typography color="error" variant="body2">
                            {job.error_message}
                          </Typography>
                        )}
                      </Box>
                      <Chip
                        color={jobColor(job.status)}
                        label={displayStatus(job.status)}
                        size="small"
                      />
                      <Stack direction="row" spacing={0.5}>
                        {job.status === "running" && (
                          <Tooltip title="Pause after this page">
                            <span>
                              <IconButton
                                aria-label="Pause search"
                                disabled={pendingAction}
                                onClick={() => void changeJobStatus(job.id, "pause")}
                                size="small"
                              >
                                <PauseRounded />
                              </IconButton>
                            </span>
                          </Tooltip>
                        )}
                        {["paused", "failed", "queued"].includes(job.status) && (
                          <Tooltip title="Resume search">
                            <span>
                              <IconButton
                                aria-label="Resume search"
                                disabled={pendingAction}
                                onClick={() => void changeJobStatus(job.id, "resume")}
                                size="small"
                              >
                                <PlayArrowRounded />
                              </IconButton>
                            </span>
                          </Tooltip>
                        )}
                        {!["completed", "cancelled"].includes(job.status) && (
                          <Tooltip title="Stop search">
                            <span>
                              <IconButton
                                aria-label="Stop search"
                                disabled={pendingAction}
                                onClick={() => void changeJobStatus(job.id, "stop")}
                                size="small"
                              >
                                <StopRounded />
                              </IconButton>
                            </span>
                          </Tooltip>
                        )}
                      </Stack>
                      {job.activity.length > 0 && (
                        <Stack className="job-activity" spacing={0.25}>
                          {job.activity.slice(0, 4).map((event) => (
                            <Typography
                              color="text.secondary"
                              key={event.id}
                              variant="caption"
                            >
                              {event.message}
                            </Typography>
                          ))}
                        </Stack>
                      )}
                    </Box>
                  );
                })}
              </Box>
            )}
          </Paper>

          {loadError && (
            <Alert className="page-alert" severity="error">
              {loadError}
            </Alert>
          )}

          <Paper className="creators-panel" elevation={0}>
            <Box className="panel-heading">
              <Box>
                <Typography sx={{ fontWeight: 700 }} variant="h6">
                  All creators
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  Search and manage your creator leads.
                </Typography>
              </Box>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <FormControl size="small" sx={{ minWidth: 180 }}>
                  <InputLabel id="export-creators-label">Export CSV</InputLabel>
                  <Select
                    label="Export CSV"
                    labelId="export-creators-label"
                    onChange={(event) => {
                      const scope = event.target.value as ExportScope;
                      setExportChoice("");
                      if (
                        scope === "all" ||
                        scope === "with_email" ||
                        scope === "ready" ||
                        scope === "filtered"
                      ) {
                        void exportCreators(scope);
                      }
                    }}
                    value={exportChoice}
                  >
                    <MenuItem disabled value="">
                      Choose export
                    </MenuItem>
                    <MenuItem value="all">All creators</MenuItem>
                    <MenuItem value="with_email">Creators with emails</MenuItem>
                    <MenuItem value="ready">Ready for outreach</MenuItem>
                    <MenuItem value="filtered">Filtered search results</MenuItem>
                  </Select>
                </FormControl>
                <Tooltip title="Refresh creators">
                  <span>
                    <IconButton
                      aria-label="Refresh creators"
                      disabled={loading || exporting}
                      onClick={() => void refreshData()}
                    >
                      {loading ? <CircularProgress size={20} /> : <RefreshRounded />}
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            </Box>

            <Box className="filter-row">
              <TextField
                className="creator-search"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search creator name"
                size="small"
                value={search}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchRounded fontSize="small" />
                      </InputAdornment>
                    ),
                  },
                }}
              />
              <FormControl className="status-filter" size="small">
                <InputLabel id="availability-filter-label">
                  Email availability
                </InputLabel>
                <Select
                  label="Email availability"
                  labelId="availability-filter-label"
                  onChange={(event) => {
                    const value = event.target.value;
                    if (
                      availabilityFilters.some((item) => item.value === value)
                    ) {
                      setEmailAvailabilityFilter(value as EmailAvailability);
                    }
                  }}
                  value={emailAvailabilityFilter}
                >
                  {availabilityFilters.map((filter) => (
                    <MenuItem key={filter.value} value={filter.value}>
                      {filter.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl className="status-filter" size="small">
                <InputLabel id="email-filter-label">Email status</InputLabel>
                <Select
                  label="Email status"
                  labelId="email-filter-label"
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "all" || emailFilters.some((item) => item.value === value)) {
                      setEmailFilter(value as EmailStatus | "all");
                    }
                  }}
                  value={emailFilter}
                >
                  {emailFilters.map((filter) => (
                    <MenuItem key={filter.value} value={filter.value}>
                      {filter.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl className="status-filter" size="small">
                <InputLabel id="category-filter-label">Category</InputLabel>
                <Select
                  label="Category"
                  labelId="category-filter-label"
                  onChange={(event) => setCategoryFilter(event.target.value)}
                  value={categoryFilter}
                >
                  <MenuItem value="all">All categories</MenuItem>
                  {categories.map((category) => (
                    <MenuItem key={category} value={category}>
                      {category}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl className="status-filter" size="small">
                <InputLabel id="pipeline-filter-label">Outreach status</InputLabel>
                <Select
                  label="Outreach status"
                  labelId="pipeline-filter-label"
                  onChange={(event) => {
                    const value = event.target.value;
                    if (
                      value === "all" ||
                      pipelineFilters.some((item) => item.value === value)
                    ) {
                      setPipelineFilter(value as PipelineStatus | "all");
                    }
                  }}
                  value={pipelineFilter}
                >
                  {pipelineFilters.map((filter) => (
                    <MenuItem key={filter.value} value={filter.value}>
                      {filter.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>

            <TableContainer className="creator-table-container">
              <Table aria-label="Creators">
                <TableHead>
                  <TableRow>
                    <TableCell>Channel</TableCell>
                    <TableCell>YouTube URL</TableCell>
                    <TableCell align="right">Subscribers</TableCell>
                    <TableCell>Email</TableCell>
                    <TableCell>Category</TableCell>
                    <TableCell>Email status</TableCell>
                    <TableCell>Outreach status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {loading && creators.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <Box className="table-loading">
                          <CircularProgress size={24} />
                          <Typography color="text.secondary">Loading creators…</Typography>
                        </Box>
                      </TableCell>
                    </TableRow>
                  ) : filteredCreators.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <Box className="empty-state">
                          <Typography sx={{ fontWeight: 650 }}>
                            {creators.length === 0
                              ? "No creators yet"
                              : "No matching creators"}
                          </Typography>
                          <Typography color="text.secondary" variant="body2">
                            {creators.length === 0
                              ? "Run a search or add a creator to begin."
                              : "Try changing your search or filters."}
                          </Typography>
                        </Box>
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedCreators.map((creator) => (
                      <TableRow
                        hover
                        key={creator.id}
                        onClick={() => openCreator(creator)}
                        sx={{ cursor: "pointer" }}
                      >
                        <TableCell>
                          <Stack
                            direction="row"
                            spacing={1.25}
                            sx={{ alignItems: "center" }}
                          >
                            <Avatar className="creator-avatar">
                              {creator.channel_name.slice(0, 1).toUpperCase()}
                            </Avatar>
                            <Button
                              className="creator-name-button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openCreator(creator);
                              }}
                            >
                              {creator.channel_name}
                            </Button>
                          </Stack>
                        </TableCell>
                        <TableCell>
                          <Button
                            component="a"
                            href={creator.channel_url}
                            onClick={(event) => event.stopPropagation()}
                            rel="noreferrer"
                            size="small"
                            target="_blank"
                            endIcon={<OpenInNewRounded fontSize="small" />}
                          >
                            Open channel
                          </Button>
                        </TableCell>
                        <TableCell align="right">
                          {creator.subscriber_count === null
                            ? "—"
                            : creator.subscriber_count.toLocaleString()}
                        </TableCell>
                        <TableCell>
                          {creator.email_records[0]?.email ?? creator.email ? (
                            <Button
                              className="creator-email-button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openCreator(creator);
                              }}
                              size="small"
                              title={`View email details for ${creator.channel_name}`}
                            >
                              {creator.email_records[0]?.email ?? creator.email}
                              {creator.email_records.length > 1
                                ? ` +${creator.email_records.length - 1}`
                                : ""}
                            </Button>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>{creator.category ?? "—"}</TableCell>
                        <TableCell>
                          <Chip
                            color={emailColor(creator.email_status)}
                            label={displayStatus(creator.email_status)}
                            size="small"
                          />
                        </TableCell>
                        <TableCell>
                          <Chip
                            color={pipelineColor(creator.pipeline_status)}
                            label={displayStatus(creator.pipeline_status)}
                            size="small"
                            variant="outlined"
                          />
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              className="table-footer"
              component="div"
              count={filteredCreators.length}
              labelDisplayedRows={({ from, to, count }) =>
                `${from}–${to} of ${count} creators`
              }
              onPageChange={(_event, nextPage) => setPage(nextPage)}
              onRowsPerPageChange={(event) => {
                setRowsPerPage(Number(event.target.value));
                setPage(0);
              }}
              page={currentPage}
              rowsPerPage={rowsPerPage}
              rowsPerPageOptions={[25, 50, 100]}
            />
          </Paper>
        </Box>
      </Box>

      <CreatorDialog
        creator={editingCreator}
        emailBusy={emailBusy}
        emailError={emailError}
        emailNotice={emailNotice}
        error={saveError}
        contactBusy={contactBusy}
        contactError={contactError}
        contactHistory={contactHistory}
        contactLoading={contactLoading}
        onAddContact={addContactHistory}
        onAddManualEmail={addManualEmail}
        onCollectEmails={collectEmails}
        onClose={() => setDialogOpen(false)}
        onQueueManualVerification={queueManualVerification}
        onSave={(draft) => void saveCreator(draft)}
        open={dialogOpen}
        saving={saving}
      />
    </ThemeProvider>
  );
}

export default App;
