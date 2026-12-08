CREATE TABLE "game_result_sources" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"tournament_id" uuid NOT NULL,
	"publisher_id" uuid NOT NULL,
	"signing_key" text NOT NULL,
	"connected" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_source_signing_key_ck" CHECK ("game_result_sources"."signing_key" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "game_result_sources" ADD CONSTRAINT "game_result_sources_publisher_id_users_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_result_sources" ADD CONSTRAINT "game_result_sources_match_id_tournament_id_matches_id_tournament_id_fk" FOREIGN KEY ("match_id","tournament_id") REFERENCES "public"."matches"("id","tournament_id") ON DELETE no action ON UPDATE no action;