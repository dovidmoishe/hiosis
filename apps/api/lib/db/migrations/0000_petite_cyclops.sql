CREATE TYPE "public"."application_state" AS ENUM('submitted', 'under_review', 'accepted', 'rejected', 'waitlisted', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."job_state" AS ENUM('pending', 'running', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."match_state" AS ENUM('scheduled', 'awaiting_attendance', 'in_progress', 'awaiting_results', 'under_review', 'completed', 'disputed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."progression_state" AS ENUM('pending', 'qualified', 'eliminated', 'disqualified', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."result_state" AS ENUM('draft', 'submitted', 'verified', 'superseded', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."stream_state" AS ENUM('ready', 'live', 'interrupted', 'ended', 'unavailable', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."tournament_category" AS ENUM('official', 'community', 'publisher');--> statement-breakpoint
CREATE TYPE "public"."tournament_state" AS ENUM('draft', 'published', 'registration_open', 'registration_closed', 'participants_locked', 'scheduled', 'in_progress', 'completed', 'archived', 'cancelled');--> statement-breakpoint
CREATE TABLE "achievement_issuers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"category" "tournament_category" NOT NULL,
	"name_snapshot" text NOT NULL,
	"signing_key_ref" text,
	"approved_by" uuid NOT NULL,
	"approved_types" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "issuer_identity_uq" UNIQUE("id","tournament_id","category")
);
--> statement-breakpoint
CREATE TABLE "achievements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"issuer_id" uuid NOT NULL,
	"category" "tournament_category" NOT NULL,
	"user_id" uuid,
	"team_id" uuid,
	"type" text NOT NULL,
	"basis_snapshot_id" uuid NOT NULL,
	"basis" jsonb NOT NULL,
	"award_key" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"correction_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "achievements_award_key_unique" UNIQUE("award_key"),
	CONSTRAINT "achievement_recipient_ck" CHECK (num_nonnulls("achievements"."user_id", "achievements"."team_id") = 1),
	CONSTRAINT "official_champion_issuer_ck" CHECK ("achievements"."type" <> 'official_championship' or "achievements"."category" = 'official'),
	CONSTRAINT "achievement_revocation_ck" CHECK ("achievements"."revoked_at" is null or "achievements"."correction_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"applied_by" uuid NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"state" "application_state" DEFAULT 'submitted' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"decision_reason" text,
	"late_override_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "application_team_tournament_uq" UNIQUE("tournament_id","team_id"),
	CONSTRAINT "application_identity_uq" UNIQUE("id","tournament_id","team_id","game_id")
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"actor_kind" text NOT NULL,
	"tournament_id" uuid,
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"request_id" text NOT NULL,
	"reason" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_actor_ck" CHECK (("audit_events"."actor_kind" = 'user' and "audit_events"."actor_id" is not null) or ("audit_events"."actor_kind" = 'system' and "audit_events"."actor_id" is null))
);
--> statement-breakpoint
CREATE TABLE "audit_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"result_revision_id" uuid NOT NULL,
	"media_object_id" uuid,
	"written_observation" text,
	"external_reference" text,
	"attached_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_material_basis_ck" CHECK (num_nonnulls("audit_materials"."media_object_id", "audit_materials"."written_observation", "audit_materials"."external_reference") >= 1)
);
--> statement-breakpoint
CREATE TABLE "auth_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"turnkey_organisation_id" text NOT NULL,
	"turnkey_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "auth_identity_provider_uq" UNIQUE("turnkey_organisation_id","turnkey_user_id")
);
--> statement-breakpoint
CREATE TABLE "background_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" "job_state" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_by" text,
	"lease_expires_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "background_jobs_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "job_attempts_ck" CHECK ("background_jobs"."attempts" >= 0 and "background_jobs"."max_attempts" > 0),
	CONSTRAINT "job_lease_ck" CHECK (("background_jobs"."locked_by" is null) = ("background_jobs"."lease_expires_at" is null))
);
--> statement-breakpoint
CREATE TABLE "dispute_rulings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dispute_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"ruled_by" uuid NOT NULL,
	"ruling" jsonb NOT NULL,
	"downstream_impact" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dispute_ruling_revision_uq" UNIQUE("dispute_id","revision"),
	CONSTRAINT "ruling_revision_ck" CHECK ("dispute_rulings"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"result_revision_id" uuid,
	"raised_by" uuid NOT NULL,
	"team_id" uuid,
	"assigned_reviewer_id" uuid,
	"state" text DEFAULT 'open' NOT NULL,
	"reason" text NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "dispute_state_ck" CHECK ("disputes"."state" in ('open','under_review','resolved','escalated','withdrawn'))
);
--> statement-breakpoint
CREATE TABLE "draw_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stage_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"method" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"random_seed" text,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"locked_at" timestamp with time zone,
	CONSTRAINT "draw_stage_revision_uq" UNIQUE("stage_id","revision"),
	CONSTRAINT "draw_id_stage_tournament_uq" UNIQUE("id","stage_id","tournament_id"),
	CONSTRAINT "draw_method_ck" CHECK ("draw_revisions"."method" in ('manual','random','seeded')),
	CONSTRAINT "draw_revision_ck" CHECK ("draw_revisions"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "draw_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draw_revision_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"entry_id" uuid,
	"source_match_id" uuid,
	"source_placement" integer,
	"bye" boolean DEFAULT false NOT NULL,
	CONSTRAINT "draw_match_position_uq" UNIQUE("draw_revision_id","match_id","position"),
	CONSTRAINT "draw_slot_source_ck" CHECK (num_nonnulls("draw_slots"."entry_id", "draw_slots"."source_match_id") + case when "draw_slots"."bye" then 1 else 0 end = 1),
	CONSTRAINT "draw_source_placement_ck" CHECK (("draw_slots"."source_match_id" is null and "draw_slots"."source_placement" is null) or ("draw_slots"."source_match_id" is not null and "draw_slots"."source_placement" is not null and "draw_slots"."source_placement" > 0 and "draw_slots"."source_match_id" <> "draw_slots"."match_id")),
	CONSTRAINT "draw_slot_position_ck" CHECK ("draw_slots"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "eligibility_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"user_id" uuid,
	"team_id" uuid,
	"checkpoint" text NOT NULL,
	"eligible" boolean NOT NULL,
	"progress" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "eligibility_subject_ck" CHECK (num_nonnulls("eligibility_evaluations"."user_id", "eligibility_evaluations"."team_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "eligibility_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"tournament_id" uuid,
	"revision" integer NOT NULL,
	"requirements" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "eligibility_policy_id_game_uq" UNIQUE("id","game_id"),
	CONSTRAINT "eligibility_revision_ck" CHECK ("eligibility_policies"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"accepted_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"release_reason" text,
	"seed" integer,
	"progression" "progression_state" DEFAULT 'pending' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "entries_application_id_unique" UNIQUE("application_id"),
	CONSTRAINT "entry_team_tournament_uq" UNIQUE("tournament_id","team_id"),
	CONSTRAINT "entry_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "entry_id_team_uq" UNIQUE("id","team_id"),
	CONSTRAINT "entry_release_ck" CHECK ("entries"."released_at" is null or ("entries"."released_at" >= "entries"."created_at" and "entries"."release_reason" is not null)),
	CONSTRAINT "entry_seed_ck" CHECK ("entries"."seed" is null or "entries"."seed" > 0)
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"active_team_capacity" integer,
	"roster_min" integer NOT NULL,
	"roster_max" integer NOT NULL,
	"lineup_size" integer NOT NULL,
	"required_active_members" integer NOT NULL,
	"max_concurrent_teams_per_player" integer DEFAULT 1 NOT NULL,
	"policy" jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "games_slug_unique" UNIQUE("slug"),
	CONSTRAINT "game_roster_ck" CHECK ("games"."roster_min" > 0 and "games"."roster_max" >= "games"."roster_min" and "games"."lineup_size" > 0 and "games"."lineup_size" <= "games"."roster_max" and "games"."required_active_members" between 1 and "games"."roster_max"),
	CONSTRAINT "game_capacity_ck" CHECK ("games"."active_team_capacity" is null or "games"."active_team_capacity" > 0),
	CONSTRAINT "game_membership_limit_ck" CHECK ("games"."max_concurrent_teams_per_player" = 1)
);
--> statement-breakpoint
CREATE TABLE "heats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stage_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "heat_stage_ordinal_uq" UNIQUE("stage_id","ordinal"),
	CONSTRAINT "heat_identity_uq" UNIQUE("id","stage_id","tournament_id"),
	CONSTRAINT "heat_ordinal_ck" CHECK ("heats"."ordinal" > 0)
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"response" jsonb,
	"state" text DEFAULT 'processing' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_actor_operation_uq" UNIQUE("actor_id","operation","key"),
	CONSTRAINT "idempotency_state_ck" CHECK ("idempotency_keys"."state" in ('processing','completed','failed')),
	CONSTRAINT "idempotency_expiry_ck" CHECK ("idempotency_keys"."expires_at" > "idempotency_keys"."created_at")
);
--> statement-breakpoint
CREATE TABLE "inactivity_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"policy_snapshot" jsonb NOT NULL,
	"state" text DEFAULT 'warned' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"response_deadline" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"reason" text NOT NULL,
	CONSTRAINT "inactivity_state_ck" CHECK ("inactivity_cases"."state" in ('warned','protected','restored','released','reactivation_requested','reactivated','rejected'))
);
--> statement-breakpoint
CREATE TABLE "match_lineups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participant_id" uuid NOT NULL,
	"roster_id" uuid NOT NULL,
	"roster_player_id" uuid NOT NULL,
	CONSTRAINT "lineup_player_uq" UNIQUE("participant_id","roster_player_id")
);
--> statement-breakpoint
CREATE TABLE "match_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"encrypted_room_details" text,
	"private_instructions" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "match_operations_revision_uq" UNIQUE("match_id","revision"),
	CONSTRAINT "operations_revision_ck" CHECK ("match_operations"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "match_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"roster_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"attendance" text DEFAULT 'pending' NOT NULL,
	"checked_by" uuid,
	"checked_at" timestamp with time zone,
	CONSTRAINT "match_participant_entry_uq" UNIQUE("match_id","entry_id"),
	CONSTRAINT "match_participant_position_uq" UNIQUE("match_id","position"),
	CONSTRAINT "participant_id_match_uq" UNIQUE("id","match_id"),
	CONSTRAINT "participant_id_roster_uq" UNIQUE("id","roster_id"),
	CONSTRAINT "participant_attendance_ck" CHECK ("match_participants"."attendance" in ('pending','present','absent','excused')),
	CONSTRAINT "participant_position_ck" CHECK ("match_participants"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "match_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"capability" text NOT NULL,
	"assigned_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "match_staff_capability_ck" CHECK ("match_staff"."capability" in ('host','spectate','broadcast','audit','verify','resolve_dispute'))
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"heat_id" uuid,
	"ordinal" integer NOT NULL,
	"state" "match_state" DEFAULT 'scheduled' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"scheduled_end_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"cancellation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "match_stage_ordinal_uq" UNIQUE("stage_id","ordinal"),
	CONSTRAINT "match_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "match_id_stage_tournament_uq" UNIQUE("id","stage_id","tournament_id"),
	CONSTRAINT "match_ordinal_ck" CHECK ("matches"."ordinal" > 0),
	CONSTRAINT "match_schedule_dates_ck" CHECK ("matches"."scheduled_end_at" is null or ("matches"."scheduled_at" is not null and "matches"."scheduled_end_at" > "matches"."scheduled_at")),
	CONSTRAINT "match_actual_dates_ck" CHECK ("matches"."ended_at" is null or ("matches"."started_at" is not null and "matches"."ended_at" >= "matches"."started_at"))
);
--> statement-breakpoint
CREATE TABLE "media_objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_key" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"content_type" text NOT NULL,
	"checksum" text NOT NULL,
	"retention_class" text NOT NULL,
	"expires_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_objects_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notification_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"state" "job_state" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"provider_message_id" text,
	"last_error_code" text,
	"next_attempt_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_delivery_channel_uq" UNIQUE("notification_id","channel"),
	CONSTRAINT "delivery_attempts_ck" CHECK ("notification_deliveries"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"type" text NOT NULL,
	"enabled" boolean NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "notification_preference_uq" UNIQUE("user_id","channel","type")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"game_id" uuid,
	"team_id" uuid,
	"tournament_id" uuid,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"essential" boolean DEFAULT false NOT NULL,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notification_recipient_dedupe_uq" UNIQUE("user_id","dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "organisation_games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"approved_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "organisation_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "organisations_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organisation_approval_ck" CHECK (("organisations"."approved_by" is null) = ("organisations"."approved_at" is null))
);
--> statement-breakpoint
CREATE TABLE "ownership_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_people_ck" CHECK ("ownership_transfers"."from_user_id" <> "ownership_transfers"."to_user_id"),
	CONSTRAINT "transfer_state_ck" CHECK ("ownership_transfers"."state" in ('pending','accepted','rejected','expired','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "permission_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"capability" text NOT NULL,
	"platform_scope" boolean DEFAULT false NOT NULL,
	"team_id" uuid,
	"tournament_id" uuid,
	"organisation_id" uuid,
	"granted_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "grant_one_scope_ck" CHECK ((case when "permission_grants"."platform_scope" then 1 else 0 end) + num_nonnulls("permission_grants"."team_id", "permission_grants"."tournament_id", "permission_grants"."organisation_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "player_game_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"handle" text,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "player_game_profile_uq" UNIQUE("user_id","game_id"),
	CONSTRAINT "profile_confirmation_ck" CHECK (("player_game_profiles"."confirmed_by" is null) = ("player_game_profiles"."confirmed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "progression_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"source_result_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"destination_stage_id" uuid,
	"state" "progression_state" NOT NULL,
	"effect_key" text NOT NULL,
	"superseded_at" timestamp with time zone,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "progression_events_effect_key_unique" UNIQUE("effect_key")
);
--> statement-breakpoint
CREATE TABLE "publication_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"achievement_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"attempt" integer NOT NULL,
	"publication_key" text NOT NULL,
	"chain_namespace" text NOT NULL,
	"chain_reference" text NOT NULL,
	"transaction_hash" text,
	"provider_request_id" text,
	"record_hash" text NOT NULL,
	"state" "job_state" DEFAULT 'pending' NOT NULL,
	"last_error_code" text,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publication_attempt_uq" UNIQUE("publication_key","attempt"),
	CONSTRAINT "publication_transaction_uq" UNIQUE("chain_namespace","chain_reference","transaction_hash"),
	CONSTRAINT "publication_operation_ck" CHECK ("publication_attempts"."operation" in ('issue','correct','revoke')),
	CONSTRAINT "publication_attempt_ck" CHECK ("publication_attempts"."attempt" > 0)
);
--> statement-breakpoint
CREATE TABLE "registry_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"release_reason" text,
	CONSTRAINT "registry_release_ck" CHECK ("registry_allocations"."released_at" is null or ("registry_allocations"."released_at" >= "registry_allocations"."created_at" and "registry_allocations"."release_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "result_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"state" "result_state" DEFAULT 'draft' NOT NULL,
	"entered_by" uuid NOT NULL,
	"observation_basis" text NOT NULL,
	"reason" text NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "result_match_revision_uq" UNIQUE("match_id","revision"),
	CONSTRAINT "result_id_match_uq" UNIQUE("id","match_id"),
	CONSTRAINT "result_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "result_verified_metadata_ck" CHECK (("result_revisions"."state" in ('verified','superseded') and "result_revisions"."verified_by" is not null and "result_revisions"."verified_at" is not null) or ("result_revisions"."state" not in ('verified','superseded') and "result_revisions"."verified_by" is null and "result_revisions"."verified_at" is null)),
	CONSTRAINT "result_revision_ck" CHECK ("result_revisions"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "result_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"result_revision_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"placement" integer,
	"score" numeric(20, 6),
	"points" numeric(20, 6),
	"outcome" text NOT NULL,
	"metrics" jsonb NOT NULL,
	CONSTRAINT "score_result_participant_uq" UNIQUE("result_revision_id","participant_id"),
	CONSTRAINT "score_placement_ck" CHECK ("result_scores"."placement" is null or "result_scores"."placement" > 0),
	CONSTRAINT "score_outcome_ck" CHECK ("result_scores"."outcome" in ('win','loss','draw','placed','forfeit','disqualified','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "retention_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_class" text NOT NULL,
	"revision" integer NOT NULL,
	"retain_days" integer,
	"legal_basis" text NOT NULL,
	"policy" jsonb NOT NULL,
	"approved_by" uuid NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_policy_revision_uq" UNIQUE("record_class","revision"),
	CONSTRAINT "retention_days_ck" CHECK ("retention_policies"."retain_days" is null or "retention_policies"."retain_days" > 0),
	CONSTRAINT "retention_revision_ck" CHECK ("retention_policies"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "roster_players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"roster_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"display_name_snapshot" text NOT NULL,
	"handle_snapshot" text,
	"substitute" boolean DEFAULT false NOT NULL,
	CONSTRAINT "roster_player_uq" UNIQUE("roster_id","user_id"),
	CONSTRAINT "roster_player_id_roster_uq" UNIQUE("id","roster_id")
);
--> statement-breakpoint
CREATE TABLE "roster_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	CONSTRAINT "roster_entry_revision_uq" UNIQUE("entry_id","revision"),
	CONSTRAINT "roster_id_team_uq" UNIQUE("id","team_id"),
	CONSTRAINT "roster_id_entry_uq" UNIQUE("id","entry_id"),
	CONSTRAINT "roster_revision_ck" CHECK ("roster_snapshots"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "rule_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"eligibility_policy_id" uuid NOT NULL,
	"format" text NOT NULL,
	"roster_min" integer NOT NULL,
	"roster_max" integer NOT NULL,
	"lineup_size" integer NOT NULL,
	"rules" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"change_reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "rules_tournament_revision_uq" UNIQUE("tournament_id","revision"),
	CONSTRAINT "rules_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "rules_roster_ck" CHECK ("rule_versions"."roster_min" > 0 and "rule_versions"."roster_max" >= "rule_versions"."roster_min" and "rule_versions"."lineup_size" between 1 and "rule_versions"."roster_max"),
	CONSTRAINT "rules_revision_ck" CHECK ("rule_versions"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"previous_schedule" jsonb NOT NULL,
	"next_schedule" jsonb NOT NULL,
	"changed_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "season_game_slug_uq" UNIQUE("game_id","slug"),
	CONSTRAINT "season_id_game_uq" UNIQUE("id","game_id"),
	CONSTRAINT "season_dates_ck" CHECK ("seasons"."ends_at" > "seasons"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"name" text NOT NULL,
	"format" text NOT NULL,
	"configuration" jsonb NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"locked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "stage_tournament_ordinal_uq" UNIQUE("tournament_id","ordinal"),
	CONSTRAINT "stage_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "stage_ordinal_ck" CHECK ("stages"."ordinal" > 0),
	CONSTRAINT "stage_state_ck" CHECK ("stages"."state" in ('draft','published','in_progress','paused','completed','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "standing_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"played" integer DEFAULT 0 NOT NULL,
	"wins" integer,
	"losses" integer,
	"points" numeric(20, 6),
	"progression" "progression_state" NOT NULL,
	"tiebreak_values" jsonb NOT NULL,
	CONSTRAINT "standing_entry_uq" UNIQUE("snapshot_id","entry_id"),
	CONSTRAINT "standing_counts_ck" CHECK ("standing_rows"."position" > 0 and "standing_rows"."played" >= 0 and ("standing_rows"."wins" is null or "standing_rows"."wins" between 0 and "standing_rows"."played") and ("standing_rows"."losses" is null or "standing_rows"."losses" between 0 and "standing_rows"."played"))
);
--> statement-breakpoint
CREATE TABLE "standing_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"stage_id" uuid,
	"rule_version_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"final" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "standings_tournament_revision_uq" UNIQUE("tournament_id","revision"),
	CONSTRAINT "standings_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "standings_revision_ck" CHECK ("standing_snapshots"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "standing_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"result_revision_id" uuid NOT NULL,
	CONSTRAINT "standings_source_uq" UNIQUE("snapshot_id","result_revision_id")
);
--> statement-breakpoint
CREATE TABLE "stream_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"broadcaster_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_session_id" text,
	"publishing_secret_ref" text,
	"playback_id" text,
	"state" "stream_state" DEFAULT 'ready' NOT NULL,
	"delay_seconds" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"last_heartbeat_at" timestamp with time zone,
	"recording_ref" text,
	"recording_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "stream_provider_session_uq" UNIQUE("provider","provider_session_id"),
	CONSTRAINT "stream_delay_ck" CHECK ("stream_sessions"."delay_seconds" >= 0),
	CONSTRAINT "stream_dates_ck" CHECK ("stream_sessions"."ended_at" is null or ("stream_sessions"."started_at" is not null and "stream_sessions"."ended_at" >= "stream_sessions"."started_at"))
);
--> statement-breakpoint
CREATE TABLE "suspensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"team_id" uuid,
	"game_id" uuid,
	"tournament_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"reason" text NOT NULL,
	"issued_by" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suspension_subject_ck" CHECK (num_nonnulls("suspensions"."user_id", "suspensions"."team_id") = 1),
	CONSTRAINT "suspension_scope_ck" CHECK (num_nonnulls("suspensions"."game_id", "suspensions"."tournament_id") <= 1),
	CONSTRAINT "suspension_dates_ck" CHECK ("suspensions"."ends_at" is null or "suspensions"."ends_at" > "suspensions"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "team_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"type" text NOT NULL,
	"source_key" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_activity_source_key_unique" UNIQUE("source_key")
);
--> statement-breakpoint
CREATE TABLE "team_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"invited_by" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitation_state_ck" CHECK ("team_invitations"."state" in ('pending','accepted','rejected','expired','revoked')),
	CONSTRAINT "invitation_expiry_ck" CHECK ("team_invitations"."expires_at" > "team_invitations"."created_at")
);
--> statement-breakpoint
CREATE TABLE "team_join_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "join_request_state_ck" CHECK ("team_join_requests"."state" in ('pending','accepted','rejected','withdrawn'))
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"leave_reason" text,
	CONSTRAINT "member_id_team_user_uq" UNIQUE("id","team_id","user_id"),
	CONSTRAINT "membership_dates_ck" CHECK ("team_members"."left_at" is null or "team_members"."left_at" >= "team_members"."created_at")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalised_name" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "team_id_game_uq" UNIQUE("id","game_id"),
	CONSTRAINT "team_name_game_uq" UNIQUE("game_id","normalised_name"),
	CONSTRAINT "team_state_ck" CHECK ("teams"."state" in ('active','at_risk','inactive','suspended','archived'))
);
--> statement-breakpoint
CREATE TABLE "tournaments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"season_id" uuid,
	"owner_id" uuid NOT NULL,
	"organisation_id" uuid,
	"associated_team_id" uuid,
	"category" "tournament_category" NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"slug" text NOT NULL,
	"state" "tournament_state" DEFAULT 'draft' NOT NULL,
	"capacity" integer NOT NULL,
	"registration_opens_at" timestamp with time zone NOT NULL,
	"registration_closes_at" timestamp with time zone NOT NULL,
	"participant_lock_at" timestamp with time zone NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"registration_closed_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "tournaments_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tournament_id_game_uq" UNIQUE("id","game_id"),
	CONSTRAINT "tournament_id_category_uq" UNIQUE("id","category"),
	CONSTRAINT "tournament_capacity_ck" CHECK ("tournaments"."capacity" > 1),
	CONSTRAINT "tournament_dates_ck" CHECK ("tournaments"."registration_closes_at" > "tournaments"."registration_opens_at" and "tournaments"."participant_lock_at" >= "tournaments"."registration_closes_at" and "tournaments"."starts_at" >= "tournaments"."participant_lock_at" and ("tournaments"."ends_at" is null or "tournaments"."ends_at" >= "tournaments"."starts_at")),
	CONSTRAINT "tournament_ownership_ck" CHECK (("tournaments"."category" = 'official' and "tournaments"."organisation_id" is null) or ("tournaments"."category" = 'community' and "tournaments"."season_id" is null and "tournaments"."organisation_id" is null) or ("tournaments"."category" = 'publisher' and "tournaments"."season_id" is null and "tournaments"."organisation_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"email_verified_at" timestamp with time zone,
	"profile_completed_at" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	"anonymised_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "waiting_list_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"reason" text,
	CONSTRAINT "waiting_list_entries_application_id_unique" UNIQUE("application_id"),
	CONSTRAINT "waitlist_id_tournament_uq" UNIQUE("id","tournament_id"),
	CONSTRAINT "waitlist_position_ck" CHECK ("waiting_list_entries"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "waiting_list_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"waiting_list_entry_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"offered_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"responded_at" timestamp with time zone,
	CONSTRAINT "offer_state_ck" CHECK ("waiting_list_offers"."state" in ('pending','accepted','declined','expired','revoked')),
	CONSTRAINT "offer_expiry_ck" CHECK ("waiting_list_offers"."expires_at" > "waiting_list_offers"."created_at")
);
--> statement-breakpoint
CREATE TABLE "wallet_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_namespace" text NOT NULL,
	"chain_reference" text NOT NULL,
	"address" text NOT NULL,
	"derivation_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_account_chain_uq" UNIQUE("wallet_id","chain_namespace","chain_reference","address")
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text DEFAULT 'embedded_identity' NOT NULL,
	"turnkey_organisation_id" text NOT NULL,
	"turnkey_wallet_id" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"provisioning_key" text NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "wallets_provisioning_key_unique" UNIQUE("provisioning_key"),
	CONSTRAINT "wallet_user_purpose_uq" UNIQUE("user_id","purpose"),
	CONSTRAINT "wallet_provider_uq" UNIQUE("turnkey_organisation_id","turnkey_wallet_id"),
	CONSTRAINT "wallet_state_ck" CHECK ("wallets"."state" in ('pending','ready','failed','disabled'))
);
--> statement-breakpoint
ALTER TABLE "achievement_issuers" ADD CONSTRAINT "achievement_issuers_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievement_issuers" ADD CONSTRAINT "achievement_issuers_tournament_id_category_tournaments_id_category_fk" FOREIGN KEY ("tournament_id","category") REFERENCES "public"."tournaments"("id","category") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_issuer_id_tournament_id_category_achievement_issuers_id_tournament_id_category_fk" FOREIGN KEY ("issuer_id","tournament_id","category") REFERENCES "public"."achievement_issuers"("id","tournament_id","category") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_basis_snapshot_id_tournament_id_standing_snapshots_id_tournament_id_fk" FOREIGN KEY ("basis_snapshot_id","tournament_id") REFERENCES "public"."standing_snapshots"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_applied_by_users_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_evaluation_id_eligibility_evaluations_id_fk" FOREIGN KEY ("evaluation_id") REFERENCES "public"."eligibility_evaluations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_tournament_id_game_id_tournaments_id_game_id_fk" FOREIGN KEY ("tournament_id","game_id") REFERENCES "public"."tournaments"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_team_id_game_id_teams_id_game_id_fk" FOREIGN KEY ("team_id","game_id") REFERENCES "public"."teams"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_rule_version_id_tournament_id_rule_versions_id_tournament_id_fk" FOREIGN KEY ("rule_version_id","tournament_id") REFERENCES "public"."rule_versions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_materials" ADD CONSTRAINT "audit_materials_result_revision_id_result_revisions_id_fk" FOREIGN KEY ("result_revision_id") REFERENCES "public"."result_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_materials" ADD CONSTRAINT "audit_materials_media_object_id_media_objects_id_fk" FOREIGN KEY ("media_object_id") REFERENCES "public"."media_objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_materials" ADD CONSTRAINT "audit_materials_attached_by_users_id_fk" FOREIGN KEY ("attached_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD CONSTRAINT "auth_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispute_rulings" ADD CONSTRAINT "dispute_rulings_dispute_id_disputes_id_fk" FOREIGN KEY ("dispute_id") REFERENCES "public"."disputes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispute_rulings" ADD CONSTRAINT "dispute_rulings_ruled_by_users_id_fk" FOREIGN KEY ("ruled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_raised_by_users_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_assigned_reviewer_id_users_id_fk" FOREIGN KEY ("assigned_reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_match_id_tournament_id_matches_id_tournament_id_fk" FOREIGN KEY ("match_id","tournament_id") REFERENCES "public"."matches"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_result_revision_id_match_id_result_revisions_id_match_id_fk" FOREIGN KEY ("result_revision_id","match_id") REFERENCES "public"."result_revisions"("id","match_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draw_revisions" ADD CONSTRAINT "draw_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draw_revisions" ADD CONSTRAINT "draw_revisions_stage_id_tournament_id_stages_id_tournament_id_fk" FOREIGN KEY ("stage_id","tournament_id") REFERENCES "public"."stages"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draw_slots" ADD CONSTRAINT "draw_slots_draw_revision_id_stage_id_tournament_id_draw_revisions_id_stage_id_tournament_id_fk" FOREIGN KEY ("draw_revision_id","stage_id","tournament_id") REFERENCES "public"."draw_revisions"("id","stage_id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draw_slots" ADD CONSTRAINT "draw_slots_match_id_stage_id_tournament_id_matches_id_stage_id_tournament_id_fk" FOREIGN KEY ("match_id","stage_id","tournament_id") REFERENCES "public"."matches"("id","stage_id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draw_slots" ADD CONSTRAINT "draw_slots_entry_id_tournament_id_entries_id_tournament_id_fk" FOREIGN KEY ("entry_id","tournament_id") REFERENCES "public"."entries"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draw_slots" ADD CONSTRAINT "draw_slots_source_match_id_tournament_id_matches_id_tournament_id_fk" FOREIGN KEY ("source_match_id","tournament_id") REFERENCES "public"."matches"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_evaluations" ADD CONSTRAINT "eligibility_evaluations_policy_id_eligibility_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."eligibility_policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_evaluations" ADD CONSTRAINT "eligibility_evaluations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_evaluations" ADD CONSTRAINT "eligibility_evaluations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_policies" ADD CONSTRAINT "eligibility_policies_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_policies" ADD CONSTRAINT "eligibility_policies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_policies" ADD CONSTRAINT "eligibility_policies_tournament_id_game_id_tournaments_id_game_id_fk" FOREIGN KEY ("tournament_id","game_id") REFERENCES "public"."tournaments"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_application_id_tournament_id_team_id_game_id_applications_id_tournament_id_team_id_game_id_fk" FOREIGN KEY ("application_id","tournament_id","team_id","game_id") REFERENCES "public"."applications"("id","tournament_id","team_id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heats" ADD CONSTRAINT "heats_stage_id_tournament_id_stages_id_tournament_id_fk" FOREIGN KEY ("stage_id","tournament_id") REFERENCES "public"."stages"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inactivity_cases" ADD CONSTRAINT "inactivity_cases_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inactivity_cases" ADD CONSTRAINT "inactivity_cases_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_lineups" ADD CONSTRAINT "match_lineups_participant_id_roster_id_match_participants_id_roster_id_fk" FOREIGN KEY ("participant_id","roster_id") REFERENCES "public"."match_participants"("id","roster_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_lineups" ADD CONSTRAINT "match_lineups_roster_player_id_roster_id_roster_players_id_roster_id_fk" FOREIGN KEY ("roster_player_id","roster_id") REFERENCES "public"."roster_players"("id","roster_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_operations" ADD CONSTRAINT "match_operations_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_operations" ADD CONSTRAINT "match_operations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_match_id_tournament_id_matches_id_tournament_id_fk" FOREIGN KEY ("match_id","tournament_id") REFERENCES "public"."matches"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_entry_id_tournament_id_entries_id_tournament_id_fk" FOREIGN KEY ("entry_id","tournament_id") REFERENCES "public"."entries"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_roster_id_entry_id_roster_snapshots_id_entry_id_fk" FOREIGN KEY ("roster_id","entry_id") REFERENCES "public"."roster_snapshots"("id","entry_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_staff" ADD CONSTRAINT "match_staff_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_staff" ADD CONSTRAINT "match_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_staff" ADD CONSTRAINT "match_staff_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_stage_id_tournament_id_stages_id_tournament_id_fk" FOREIGN KEY ("stage_id","tournament_id") REFERENCES "public"."stages"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_heat_id_stage_id_tournament_id_heats_id_stage_id_tournament_id_fk" FOREIGN KEY ("heat_id","stage_id","tournament_id") REFERENCES "public"."heats"("id","stage_id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_objects" ADD CONSTRAINT "media_objects_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_games" ADD CONSTRAINT "organisation_games_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_games" ADD CONSTRAINT "organisation_games_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_games" ADD CONSTRAINT "organisation_games_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_members" ADD CONSTRAINT "organisation_members_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_members" ADD CONSTRAINT "organisation_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game_profiles" ADD CONSTRAINT "player_game_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game_profiles" ADD CONSTRAINT "player_game_profiles_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game_profiles" ADD CONSTRAINT "player_game_profiles_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progression_events" ADD CONSTRAINT "progression_events_source_result_id_tournament_id_result_revisions_id_tournament_id_fk" FOREIGN KEY ("source_result_id","tournament_id") REFERENCES "public"."result_revisions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progression_events" ADD CONSTRAINT "progression_events_entry_id_tournament_id_entries_id_tournament_id_fk" FOREIGN KEY ("entry_id","tournament_id") REFERENCES "public"."entries"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progression_events" ADD CONSTRAINT "progression_events_destination_stage_id_tournament_id_stages_id_tournament_id_fk" FOREIGN KEY ("destination_stage_id","tournament_id") REFERENCES "public"."stages"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_attempts" ADD CONSTRAINT "publication_attempts_achievement_id_achievements_id_fk" FOREIGN KEY ("achievement_id") REFERENCES "public"."achievements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry_allocations" ADD CONSTRAINT "registry_allocations_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry_allocations" ADD CONSTRAINT "registry_allocations_team_id_game_id_teams_id_game_id_fk" FOREIGN KEY ("team_id","game_id") REFERENCES "public"."teams"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_revisions" ADD CONSTRAINT "result_revisions_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_revisions" ADD CONSTRAINT "result_revisions_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_revisions" ADD CONSTRAINT "result_revisions_match_id_tournament_id_matches_id_tournament_id_fk" FOREIGN KEY ("match_id","tournament_id") REFERENCES "public"."matches"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_revisions" ADD CONSTRAINT "result_revisions_rule_version_id_tournament_id_rule_versions_id_tournament_id_fk" FOREIGN KEY ("rule_version_id","tournament_id") REFERENCES "public"."rule_versions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_scores" ADD CONSTRAINT "result_scores_result_revision_id_match_id_result_revisions_id_match_id_fk" FOREIGN KEY ("result_revision_id","match_id") REFERENCES "public"."result_revisions"("id","match_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_scores" ADD CONSTRAINT "result_scores_participant_id_match_id_match_participants_id_match_id_fk" FOREIGN KEY ("participant_id","match_id") REFERENCES "public"."match_participants"("id","match_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_policies" ADD CONSTRAINT "retention_policies_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_players" ADD CONSTRAINT "roster_players_roster_id_team_id_roster_snapshots_id_team_id_fk" FOREIGN KEY ("roster_id","team_id") REFERENCES "public"."roster_snapshots"("id","team_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_players" ADD CONSTRAINT "roster_players_membership_id_team_id_user_id_team_members_id_team_id_user_id_fk" FOREIGN KEY ("membership_id","team_id","user_id") REFERENCES "public"."team_members"("id","team_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_entry_id_team_id_entries_id_team_id_fk" FOREIGN KEY ("entry_id","team_id") REFERENCES "public"."entries"("id","team_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_entry_id_tournament_id_entries_id_tournament_id_fk" FOREIGN KEY ("entry_id","tournament_id") REFERENCES "public"."entries"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_rule_version_id_tournament_id_rule_versions_id_tournament_id_fk" FOREIGN KEY ("rule_version_id","tournament_id") REFERENCES "public"."rule_versions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_tournament_id_game_id_tournaments_id_game_id_fk" FOREIGN KEY ("tournament_id","game_id") REFERENCES "public"."tournaments"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_eligibility_policy_id_game_id_eligibility_policies_id_game_id_fk" FOREIGN KEY ("eligibility_policy_id","game_id") REFERENCES "public"."eligibility_policies"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stages" ADD CONSTRAINT "stages_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stages" ADD CONSTRAINT "stages_rule_version_id_tournament_id_rule_versions_id_tournament_id_fk" FOREIGN KEY ("rule_version_id","tournament_id") REFERENCES "public"."rule_versions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_rows" ADD CONSTRAINT "standing_rows_snapshot_id_tournament_id_standing_snapshots_id_tournament_id_fk" FOREIGN KEY ("snapshot_id","tournament_id") REFERENCES "public"."standing_snapshots"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_rows" ADD CONSTRAINT "standing_rows_entry_id_tournament_id_entries_id_tournament_id_fk" FOREIGN KEY ("entry_id","tournament_id") REFERENCES "public"."entries"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_snapshots" ADD CONSTRAINT "standing_snapshots_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_snapshots" ADD CONSTRAINT "standing_snapshots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_snapshots" ADD CONSTRAINT "standing_snapshots_stage_id_tournament_id_stages_id_tournament_id_fk" FOREIGN KEY ("stage_id","tournament_id") REFERENCES "public"."stages"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_snapshots" ADD CONSTRAINT "standing_snapshots_rule_version_id_tournament_id_rule_versions_id_tournament_id_fk" FOREIGN KEY ("rule_version_id","tournament_id") REFERENCES "public"."rule_versions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_sources" ADD CONSTRAINT "standing_sources_snapshot_id_tournament_id_standing_snapshots_id_tournament_id_fk" FOREIGN KEY ("snapshot_id","tournament_id") REFERENCES "public"."standing_snapshots"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standing_sources" ADD CONSTRAINT "standing_sources_result_revision_id_tournament_id_result_revisions_id_tournament_id_fk" FOREIGN KEY ("result_revision_id","tournament_id") REFERENCES "public"."result_revisions"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_sessions" ADD CONSTRAINT "stream_sessions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_sessions" ADD CONSTRAINT "stream_sessions_broadcaster_id_users_id_fk" FOREIGN KEY ("broadcaster_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspensions" ADD CONSTRAINT "suspensions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspensions" ADD CONSTRAINT "suspensions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspensions" ADD CONSTRAINT "suspensions_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspensions" ADD CONSTRAINT "suspensions_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspensions" ADD CONSTRAINT "suspensions_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_activity" ADD CONSTRAINT "team_activity_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_join_requests" ADD CONSTRAINT "team_join_requests_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_join_requests" ADD CONSTRAINT "team_join_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_join_requests" ADD CONSTRAINT "team_join_requests_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_game_id_teams_id_game_id_fk" FOREIGN KEY ("team_id","game_id") REFERENCES "public"."teams"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_season_id_game_id_seasons_id_game_id_fk" FOREIGN KEY ("season_id","game_id") REFERENCES "public"."seasons"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_associated_team_id_game_id_teams_id_game_id_fk" FOREIGN KEY ("associated_team_id","game_id") REFERENCES "public"."teams"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list_entries" ADD CONSTRAINT "waiting_list_entries_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list_entries" ADD CONSTRAINT "waiting_list_entries_application_id_tournament_id_team_id_game_id_applications_id_tournament_id_team_id_game_id_fk" FOREIGN KEY ("application_id","tournament_id","team_id","game_id") REFERENCES "public"."applications"("id","tournament_id","team_id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list_offers" ADD CONSTRAINT "waiting_list_offers_offered_by_users_id_fk" FOREIGN KEY ("offered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list_offers" ADD CONSTRAINT "waiting_list_offers_waiting_list_entry_id_tournament_id_waiting_list_entries_id_tournament_id_fk" FOREIGN KEY ("waiting_list_entry_id","tournament_id") REFERENCES "public"."waiting_list_entries"("id","tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_accounts" ADD CONSTRAINT "wallet_accounts_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_review_idx" ON "applications" USING btree ("tournament_id","state","created_at");--> statement-breakpoint
CREATE INDEX "audit_resource_idx" ON "audit_events" USING btree ("resource_type","resource_id","created_at");--> statement-breakpoint
CREATE INDEX "auth_identity_user_idx" ON "auth_identities" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "job_claim_idx" ON "background_jobs" USING btree ("state","run_after");--> statement-breakpoint
CREATE INDEX "dispute_review_idx" ON "disputes" USING btree ("tournament_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "draw_current_published_uq" ON "draw_revisions" USING btree ("stage_id") WHERE "draw_revisions"."published_at" is not null and "draw_revisions"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "eligibility_team_recent_idx" ON "eligibility_evaluations" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX "eligibility_user_recent_idx" ON "eligibility_evaluations" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_game_revision_uq" ON "eligibility_policies" USING btree ("game_id","revision") WHERE "eligibility_policies"."tournament_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_tournament_revision_uq" ON "eligibility_policies" USING btree ("tournament_id","revision") WHERE "eligibility_policies"."tournament_id" is not null;--> statement-breakpoint
CREATE INDEX "entry_capacity_idx" ON "entries" USING btree ("tournament_id") WHERE "entries"."released_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "inactivity_open_uq" ON "inactivity_cases" USING btree ("team_id") WHERE "inactivity_cases"."resolved_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "match_staff_active_uq" ON "match_staff" USING btree ("match_id","user_id","capability") WHERE "match_staff"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "match_staff_user_idx" ON "match_staff" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "match_schedule_idx" ON "matches" USING btree ("scheduled_at","state");--> statement-breakpoint
CREATE INDEX "notification_inbox_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_game_active_uq" ON "organisation_games" USING btree ("organisation_id","game_id") WHERE "organisation_games"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_member_active_uq" ON "organisation_members" USING btree ("organisation_id","user_id") WHERE "organisation_members"."left_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "team_transfer_pending_uq" ON "ownership_transfers" USING btree ("team_id") WHERE "ownership_transfers"."state" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "grant_platform_active_uq" ON "permission_grants" USING btree ("user_id","capability") WHERE "permission_grants"."platform_scope" and "permission_grants"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "grant_team_active_uq" ON "permission_grants" USING btree ("user_id","capability","team_id") WHERE "permission_grants"."team_id" is not null and "permission_grants"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "grant_tournament_active_uq" ON "permission_grants" USING btree ("user_id","capability","tournament_id") WHERE "permission_grants"."tournament_id" is not null and "permission_grants"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "grant_org_active_uq" ON "permission_grants" USING btree ("user_id","capability","organisation_id") WHERE "permission_grants"."organisation_id" is not null and "permission_grants"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "registry_team_active_uq" ON "registry_allocations" USING btree ("team_id") WHERE "registry_allocations"."released_at" is null;--> statement-breakpoint
CREATE INDEX "registry_capacity_idx" ON "registry_allocations" USING btree ("game_id") WHERE "registry_allocations"."released_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "result_current_verified_uq" ON "result_revisions" USING btree ("match_id") WHERE "result_revisions"."state" = 'verified';--> statement-breakpoint
CREATE UNIQUE INDEX "score_result_placement_uq" ON "result_scores" USING btree ("result_revision_id","placement") WHERE "result_scores"."placement" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "standings_current_published_uq" ON "standing_snapshots" USING btree ("tournament_id") WHERE "standing_snapshots"."published_at" is not null and "standing_snapshots"."superseded_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "stream_match_active_uq" ON "stream_sessions" USING btree ("match_id") WHERE "stream_sessions"."state" in ('ready','live','interrupted');--> statement-breakpoint
CREATE INDEX "team_activity_recent_idx" ON "team_activity" USING btree ("team_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "team_invitation_pending_uq" ON "team_invitations" USING btree ("team_id","user_id") WHERE "team_invitations"."state" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "team_request_pending_uq" ON "team_join_requests" USING btree ("team_id","user_id") WHERE "team_join_requests"."state" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "team_member_active_uq" ON "team_members" USING btree ("team_id","user_id") WHERE "team_members"."left_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "player_one_active_team_per_game_uq" ON "team_members" USING btree ("user_id","game_id") WHERE "team_members"."left_at" is null;--> statement-breakpoint
CREATE INDEX "team_member_user_idx" ON "team_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tournament_discovery_idx" ON "tournaments" USING btree ("state","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email")) WHERE "users"."email" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_active_position_uq" ON "waiting_list_entries" USING btree ("tournament_id","position") WHERE "waiting_list_entries"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_offer_pending_uq" ON "waiting_list_offers" USING btree ("waiting_list_entry_id") WHERE "waiting_list_offers"."state" = 'pending';