CREATE TABLE "fixture_lineup_payouts" (
	"participant_id" uuid PRIMARY KEY NOT NULL,
	"authority" text NOT NULL,
	"members" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixture_lineup_payouts_authority_unique" UNIQUE("authority")
);
--> statement-breakpoint
ALTER TABLE "fixture_lineup_payouts" ADD CONSTRAINT "fixture_lineup_payouts_participant_id_match_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."match_participants"("id") ON DELETE no action ON UPDATE no action;