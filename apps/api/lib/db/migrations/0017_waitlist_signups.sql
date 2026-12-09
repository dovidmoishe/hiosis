CREATE TABLE "waitlist_signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "waitlist_signups_role_ck" CHECK ("waitlist_signups"."role" in ('player', 'organiser', 'fan', 'studio'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_signups_email_uq" ON "waitlist_signups" USING btree (lower("email"));