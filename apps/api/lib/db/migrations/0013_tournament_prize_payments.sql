CREATE TABLE "tournament_prize_payments" (
	"tournament_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"snapshot_id" uuid,
	"recipients" jsonb,
	"signature" text,
	"wire" text,
	"last_height" integer,
	"amounts" jsonb,
	"reason" text,
	CONSTRAINT "prize_payment_status_ck" CHECK ("tournament_prize_payments"."status" in ('waiting','signed','paid','review'))
);
--> statement-breakpoint
ALTER TABLE "tournament_prize_payments" ADD CONSTRAINT "tournament_prize_payments_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_prize_payments" ADD CONSTRAINT "tournament_prize_payments_snapshot_id_standing_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."standing_snapshots"("id") ON DELETE no action ON UPDATE no action;