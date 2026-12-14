import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";

const requiredVariables = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_OWNER_ID",
];
const missingVariables = requiredVariables.filter((name) => !process.env[name]);
if (missingVariables.length > 0) {
  throw new Error(`Missing local environment variables: ${missingVariables.join(", ")}`);
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: { autoRefreshToken: false, persistSession: false },
    realtime: { transport: WebSocket },
  },
);
const youtubeChannelId = `UC${randomBytes(11).toString("hex")}`;
let insertedChannelId;
const scrapeJobIds = [];

try {
  const { data: inserted, error: insertError } = await supabase
    .from("channels")
    .insert({
      owner_id: process.env.SUPABASE_OWNER_ID,
      youtube_channel_id: youtubeChannelId,
      channel_name: "TruckerReach Supabase smoke test",
      channel_url: `https://www.youtube.com/channel/${youtubeChannelId}`,
      location_status: "unknown",
    })
    .select("id")
    .single();

  if (insertError) throw new Error(`Channel insert failed: ${insertError.message}`);
  insertedChannelId = inserted.id;

  const { data: selected, error: selectError } = await supabase
    .from("channels")
    .select("id,youtube_channel_id")
    .eq("id", insertedChannelId)
    .single();
  if (selectError) throw new Error(`Channel select failed: ${selectError.message}`);
  if (selected.youtube_channel_id !== youtubeChannelId) {
    throw new Error("Selected channel did not match the inserted test channel.");
  }

  const { data: categorizedChannel, error: categoryError } = await supabase
    .from("channels")
    .update({ category: "Owner Operator" })
    .eq("id", insertedChannelId)
    .select("category")
    .single();
  if (categoryError) {
    throw new Error(`Creator category update failed: ${categoryError.message}`);
  }
  if (categorizedChannel.category !== "Owner Operator") {
    throw new Error("Creator category did not persist.");
  }

  const { data: contact, error: contactError } = await supabase
    .from("contact_history")
    .insert({
      owner_id: process.env.SUPABASE_OWNER_ID,
      channel_id: insertedChannelId,
      contacted_at: new Date().toISOString().slice(0, 10),
      contact_method: "email",
      message_notes: "Phase 7 contact history smoke test",
      reply_received: true,
      next_follow_up_at: new Date(Date.now() + 86_400_000)
        .toISOString()
        .slice(0, 10),
    })
    .select("id,contact_method,message_notes,reply_received,next_follow_up_at")
    .single();
  if (contactError) {
    throw new Error(`Contact history insert failed: ${contactError.message}`);
  }
  if (
    contact.contact_method !== "email" ||
    contact.reply_received !== true ||
    contact.message_notes !== "Phase 7 contact history smoke test" ||
    !contact.next_follow_up_at
  ) {
    throw new Error("Contact history details did not persist.");
  }

  const { count: replyCount, error: replyCountError } = await supabase
    .from("contact_history")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", process.env.SUPABASE_OWNER_ID)
    .eq("reply_received", true);
  if (replyCountError) {
    throw new Error(`Reply count query failed: ${replyCountError.message}`);
  }
  if ((replyCount ?? 0) < 1) throw new Error("Reply received was not counted.");

  const publicEmail = `public-${youtubeChannelId.toLowerCase()}@example.test`;
  const normalizedEmail = publicEmail.toLowerCase();
  const { data: insertedEmail, error: emailInsertError } = await supabase
    .from("channel_emails")
    .insert({
      owner_id: process.env.SUPABASE_OWNER_ID,
      channel_id: insertedChannelId,
      email: publicEmail,
      normalized_email: normalizedEmail,
      source_url: `https://www.youtube.com/channel/${youtubeChannelId}`,
      collection_method: "youtube_channel_description",
      email_type: "public",
    })
    .select("id,email,email_type,source_url,collection_method")
    .single();
  if (emailInsertError) {
    throw new Error(`Public email insert failed: ${emailInsertError.message}`);
  }
  if (
    insertedEmail.email !== publicEmail ||
    insertedEmail.email_type !== "public" ||
    insertedEmail.collection_method !== "youtube_channel_description"
  ) {
    throw new Error("Public email provenance did not persist.");
  }

  const { error: duplicateEmailError } = await supabase
    .from("channel_emails")
    .insert({
      owner_id: process.env.SUPABASE_OWNER_ID,
      channel_id: insertedChannelId,
      email: publicEmail.toUpperCase(),
      normalized_email: normalizedEmail,
      source_url: `https://www.youtube.com/watch?v=${youtubeChannelId}`,
      collection_method: "youtube_video_description",
      email_type: "public",
    });
  if (duplicateEmailError?.code !== "23505") {
    throw new Error("Duplicate channel email was not prevented.");
  }

  const manualEmail = `manual-${youtubeChannelId.toLowerCase()}@example.test`;
  const { data: insertedManualEmail, error: manualEmailError } = await supabase
    .from("channel_emails")
    .insert({
      owner_id: process.env.SUPABASE_OWNER_ID,
      channel_id: insertedChannelId,
      email: manualEmail,
      normalized_email: manualEmail,
      source_url: `https://www.youtube.com/channel/${youtubeChannelId}`,
      collection_method: "manual_verification",
      email_type: "manual",
    })
    .select("email,email_type,collection_method")
    .single();
  if (manualEmailError) {
    throw new Error(`Manual email insert failed: ${manualEmailError.message}`);
  }
  if (
    insertedManualEmail.email !== manualEmail ||
    insertedManualEmail.email_type !== "manual" ||
    insertedManualEmail.collection_method !== "manual_verification"
  ) {
    throw new Error("Manual email provenance did not persist.");
  }

  const { data: emailStatusUpdate, error: emailStatusError } = await supabase
    .from("channels")
    .update({ email: publicEmail, email_status: "email_found" })
    .eq("id", insertedChannelId)
    .select("email,email_status")
    .single();
  if (emailStatusError) {
    throw new Error(`Email status update failed: ${emailStatusError.message}`);
  }
  if (
    emailStatusUpdate.email !== publicEmail ||
    emailStatusUpdate.email_status !== "email_found"
  ) {
    throw new Error("Email status update did not persist.");
  }

  const { error: duplicateError } = await supabase.from("channels").insert({
    owner_id: process.env.SUPABASE_OWNER_ID,
    youtube_channel_id: youtubeChannelId,
    channel_name: "TruckerReach duplicate test",
    channel_url: `https://www.youtube.com/channel/${youtubeChannelId}`,
    location_status: "unknown",
  });
  if (duplicateError?.code !== "23505") {
    throw new Error("YouTube channel ID uniqueness was not enforced.");
  }

  const { data: createdJobs, error: createJobError } = await supabase.rpc(
    "create_scrape_job",
    {
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_search_term: "TruckerReach reliability smoke test",
    },
  );
  if (createJobError) throw new Error(`Scrape job insert failed: ${createJobError.message}`);
  const createdJob = createdJobs?.[0];
  if (!createdJob) throw new Error("Atomic scrape job creation returned no job.");
  scrapeJobIds.push(createdJob.id);

  const { data: createdProgress, error: createProgressError } = await supabase
    .from("search_progress")
    .select("id")
    .eq("job_id", createdJob.id)
    .single();
  if (createProgressError) {
    throw new Error(`Search progress lookup failed: ${createProgressError.message}`);
  }
  if (!createdProgress) throw new Error("Atomic scrape job creation made no checkpoint.");

  const firstWorkerId = `smoke-${randomBytes(8).toString("hex")}`;
  const secondWorkerId = `smoke-${randomBytes(8).toString("hex")}`;
  const { data: claimedJob, error: claimError } = await supabase.rpc(
    "claim_scrape_job",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_worker_id: firstWorkerId,
      p_stale_after_seconds: 90,
    },
  );
  if (claimError) throw new Error(`Scrape job claim failed: ${claimError.message}`);
  if (claimedJob?.length !== 1 || claimedJob[0].worker_id !== firstWorkerId) {
    throw new Error("Queued scrape job was not claimed by its worker.");
  }

  const { data: competingClaim, error: competingClaimError } = await supabase.rpc(
    "claim_scrape_job",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_worker_id: secondWorkerId,
      p_stale_after_seconds: 90,
    },
  );
  if (competingClaimError) {
    throw new Error(`Concurrent claim check failed: ${competingClaimError.message}`);
  }
  if (competingClaim?.length !== 0) {
    throw new Error("A second worker claimed a job with an active lease.");
  }

  const { data: pauseRequest, error: pauseRequestError } = await supabase.rpc(
    "pause_scrape_job",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_worker_id: null,
    },
  );
  if (pauseRequestError) throw new Error(`Scrape pause failed: ${pauseRequestError.message}`);
  if (pauseRequest?.[0]?.status !== "pause_requested") {
    throw new Error("Running scrape job did not enter pause_requested state.");
  }

  const { data: checkpointedJob, error: checkpointError } = await supabase.rpc(
    "finish_scrape_batch",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_worker_id: firstWorkerId,
      p_progress_id: createdProgress.id,
      p_next_page_token: "smoke-checkpoint",
      p_processed_count: 0,
      p_discovered_count: 0,
      p_activity: [],
    },
  );
  if (checkpointError) {
    throw new Error(`Batch checkpoint failed: ${checkpointError.message}`);
  }
  if (checkpointedJob?.[0]?.status !== "paused") {
    throw new Error("Pause did not persist at the batch checkpoint.");
  }

  const { data: resumedJob, error: resumeError } = await supabase.rpc(
    "resume_scrape_job",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
    },
  );
  if (resumeError) throw new Error(`Scrape resume failed: ${resumeError.message}`);
  if (resumedJob?.[0]?.status !== "queued") {
    throw new Error("Paused scrape job did not return to queued state.");
  }

  const { data: resumedClaim, error: resumedClaimError } = await supabase.rpc(
    "claim_scrape_job",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_worker_id: secondWorkerId,
      p_stale_after_seconds: 90,
    },
  );
  if (resumedClaimError) {
    throw new Error(`Resumed scrape claim failed: ${resumedClaimError.message}`);
  }
  if (resumedClaim?.[0]?.worker_id !== secondWorkerId) {
    throw new Error("Resumed job was not claimable by its next worker.");
  }

  const { data: completedJob, error: completedCheckpointError } = await supabase.rpc(
    "finish_scrape_batch",
    {
      p_job_id: createdJob.id,
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_worker_id: secondWorkerId,
      p_progress_id: createdProgress.id,
      p_next_page_token: null,
      p_processed_count: 0,
      p_discovered_count: 0,
      p_activity: [],
    },
  );
  if (completedCheckpointError) {
    throw new Error(`Final checkpoint failed: ${completedCheckpointError.message}`);
  }
  if (completedJob?.[0]?.status !== "completed") {
    throw new Error("Final scrape checkpoint did not complete the job.");
  }

  const { data: checkpointProgress, error: checkpointProgressError } = await supabase
    .from("search_progress")
    .select("pages_processed,next_page_token,status")
    .eq("id", createdProgress.id)
    .single();
  if (checkpointProgressError) {
    throw new Error(`Search checkpoint select failed: ${checkpointProgressError.message}`);
  }
  if (
    checkpointProgress.pages_processed !== 2 ||
    checkpointProgress.next_page_token !== null ||
    checkpointProgress.status !== "completed"
  ) {
    throw new Error("Search progress checkpoint did not persist correctly.");
  }

  const { data: staleJobs, error: staleJobError } = await supabase.rpc(
    "create_scrape_job",
    {
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_search_term: "TruckerReach stale recovery smoke test",
    },
  );
  if (staleJobError) throw new Error(`Stale job insert failed: ${staleJobError.message}`);
  const staleJob = staleJobs?.[0];
  if (!staleJob) throw new Error("Stale job creation returned no job.");
  scrapeJobIds.push(staleJob.id);
  const staleWorkerId = `smoke-${randomBytes(8).toString("hex")}`;
  const { error: staleClaimError } = await supabase.rpc("claim_scrape_job", {
    p_job_id: staleJob.id,
    p_owner_id: process.env.SUPABASE_OWNER_ID,
    p_worker_id: staleWorkerId,
    p_stale_after_seconds: 90,
  });
  if (staleClaimError) throw new Error(`Stale job claim failed: ${staleClaimError.message}`);
  const { error: ageHeartbeatError } = await supabase
    .from("scrape_jobs")
    .update({ last_heartbeat_at: new Date(Date.now() - 120_000).toISOString() })
    .eq("id", staleJob.id);
  if (ageHeartbeatError) {
    throw new Error(`Could not age the test heartbeat: ${ageHeartbeatError.message}`);
  }
  const { data: recoveredJobs, error: recoverError } = await supabase.rpc(
    "recover_stale_scrape_jobs",
    {
      p_owner_id: process.env.SUPABASE_OWNER_ID,
      p_stale_after_seconds: 90,
    },
  );
  if (recoverError) throw new Error(`Stale job recovery failed: ${recoverError.message}`);
  if (!recoveredJobs?.some((job) => job.id === staleJob.id && job.status === "paused")) {
    throw new Error("Stale job was not paused for recovery.");
  }

  const { data: recoveryActivity, error: recoveryActivityError } = await supabase
    .from("scrape_job_activity")
    .select("event_type")
    .eq("job_id", staleJob.id)
    .eq("event_type", "worker_stale");
  if (recoveryActivityError) {
    throw new Error(`Recovery activity query failed: ${recoveryActivityError.message}`);
  }
  if (recoveryActivity?.length !== 1) {
    throw new Error("Stale recovery activity was not recorded.");
  }

  const { data: updated, error: updateError } = await supabase
    .from("channels")
    .update({ notes: "CRUD smoke test" })
    .eq("id", insertedChannelId)
    .select("notes")
    .single();
  if (updateError) throw new Error(`Channel update failed: ${updateError.message}`);
  if (updated.notes !== "CRUD smoke test") {
    throw new Error("Channel update did not persist.");
  }

  const { data: deleted, error: deleteError } = await supabase
    .from("channels")
    .delete()
    .eq("id", insertedChannelId)
    .select("id")
    .single();
  if (deleteError) throw new Error(`Channel delete failed: ${deleteError.message}`);
  if (deleted.id !== insertedChannelId) throw new Error("Test channel was not deleted.");
  insertedChannelId = undefined;

  console.log(
    "Supabase channel/category/contact/email persistence, duplicate prevention, worker leases, checkpoints, pause/resume, and stale recovery passed.",
  );
} finally {
  for (const jobId of scrapeJobIds) {
    const { error: jobCleanupError } = await supabase
      .from("scrape_jobs")
      .delete()
      .eq("id", jobId)
      .eq("owner_id", process.env.SUPABASE_OWNER_ID);
    if (jobCleanupError) {
      throw new Error(`Could not clean up scrape job ${jobId}: ${jobCleanupError.message}`);
    }
  }
  if (insertedChannelId) {
    const { error: cleanupError } = await supabase
      .from("channels")
      .delete()
      .eq("youtube_channel_id", youtubeChannelId)
      .eq("owner_id", process.env.SUPABASE_OWNER_ID);
    if (cleanupError) {
      throw new Error(`Could not clean up the test channel: ${cleanupError.message}`);
    }
  }
}
