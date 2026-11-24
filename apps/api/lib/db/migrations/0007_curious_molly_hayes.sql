CREATE TABLE "player_profile_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"profile_version" integer NOT NULL,
	"handle" text,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_event_version_uq" UNIQUE("profile_id","profile_version"),
	CONSTRAINT "profile_event_action_ck" CHECK ("player_profile_events"."action" in ('selected','handle_changed','confirmed','rejected'))
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "player_profile_events" ADD CONSTRAINT "player_profile_events_profile_id_player_game_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."player_game_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_profile_events" ADD CONSTRAINT "player_profile_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_event_recent_idx" ON "player_profile_events" USING btree ("profile_id","created_at");--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "game_publication_ck" CHECK ("games"."published_at" is null or coalesce(("games"."policy"->>'catalogueVersion' = '1' and jsonb_typeof("games"."policy"->'formats') = 'array' and jsonb_array_length("games"."policy"->'formats') > 0 and "games"."policy"->'formats' <@ '["single_elimination","placement_heats"]'::jsonb and ("games"."policy"->>'substitutes')::integer = "games"."roster_max"-"games"."lineup_size" and "games"."lineup_size" <= "games"."roster_min" and "games"."required_active_members" >= "games"."lineup_size"),false));
--> statement-breakpoint
-- Retain the known current state of pre-catalogue profiles; do not invent earlier history.
INSERT INTO player_profile_events (profile_id, actor_id, action, profile_version, handle, reason, created_at)
SELECT id, COALESCE(confirmed_by, user_id), CASE WHEN confirmed_at IS NOT NULL THEN 'confirmed' WHEN handle IS NOT NULL THEN 'handle_changed' ELSE 'selected' END, version, handle,
'Existing profile state retained during catalogue rollout', COALESCE(confirmed_at, created_at)
FROM player_game_profiles;
