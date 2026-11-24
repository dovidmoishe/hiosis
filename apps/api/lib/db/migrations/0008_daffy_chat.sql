CREATE TABLE "eligibility_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"evaluation_id" uuid,
	"checkpoint" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution_reason" text,
	CONSTRAINT "eligibility_case_state_ck" CHECK ("eligibility_cases"."state" in ('open','resolved')),
	CONSTRAINT "eligibility_case_resolution_ck" CHECK (("eligibility_cases"."state"='open' and "eligibility_cases"."resolved_at" is null and "eligibility_cases"."resolved_by" is null) or ("eligibility_cases"."state"='resolved' and "eligibility_cases"."resolved_at" is not null and "eligibility_cases"."resolved_by" is not null and "eligibility_cases"."resolution_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "team_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"type" text NOT NULL,
	"summary" text NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_name_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"normalised_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_name_claim_uq" UNIQUE("game_id","normalised_name")
);
--> statement-breakpoint
ALTER TABLE "eligibility_cases" ADD CONSTRAINT "eligibility_cases_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_cases" ADD CONSTRAINT "eligibility_cases_evaluation_id_eligibility_evaluations_id_fk" FOREIGN KEY ("evaluation_id") REFERENCES "public"."eligibility_evaluations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_cases" ADD CONSTRAINT "eligibility_cases_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_events" ADD CONSTRAINT "team_events_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_events" ADD CONSTRAINT "team_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_name_claims" ADD CONSTRAINT "team_name_claims_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_name_claims" ADD CONSTRAINT "team_name_claims_team_id_game_id_teams_id_game_id_fk" FOREIGN KEY ("team_id","game_id") REFERENCES "public"."teams"("id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_case_open_uq" ON "eligibility_cases" USING btree ("entry_id","checkpoint") WHERE "eligibility_cases"."state"='open';--> statement-breakpoint
CREATE INDEX "team_events_recent_idx" ON "team_events" USING btree ("team_id","created_at");
--> statement-breakpoint
-- Reserve the current names of all existing teams before rename workflows begin.
INSERT INTO team_name_claims (game_id,team_id,normalised_name)
SELECT game_id,id,normalised_name FROM teams ON CONFLICT (game_id,normalised_name) DO NOTHING;
