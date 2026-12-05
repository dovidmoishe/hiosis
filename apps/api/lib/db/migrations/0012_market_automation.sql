CREATE TABLE "fixture_funding" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"tournament_id" uuid NOT NULL,
	"seed" integer NOT NULL,
	"cutoff_seconds" bigint NOT NULL,
	"signed_transaction" text,
	"last_height" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_automation" (
	"tournament_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"lead_hours" integer NOT NULL,
	"seed" integer NOT NULL,
	"budget" integer NOT NULL,
	"funding_issue" text,
	CONSTRAINT "market_automation_terms" CHECK ("market_automation"."lead_hours" in (48,72) and "market_automation"."seed">0 and "market_automation"."budget">="market_automation"."seed")
);
--> statement-breakpoint
ALTER TABLE "fixture_funding" ADD CONSTRAINT "fixture_funding_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_funding" ADD CONSTRAINT "fixture_funding_tournament_id_market_automation_tournament_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."market_automation"("tournament_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_automation" ADD CONSTRAINT "market_automation_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixture_funding_budget_idx" ON "fixture_funding" USING btree ("tournament_id");