CREATE TABLE "privileged_recoveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"identity_id" uuid NOT NULL,
	"public_key_hash" text NOT NULL,
	"approved_credentials" jsonb NOT NULL,
	"challenge_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "privileged_recoveries_challenge_id_unique" UNIQUE("challenge_id"),
	CONSTRAINT "privileged_recovery_state_ck" CHECK ("privileged_recoveries"."state" in ('pending','approved','rejected','consumed'))
);
--> statement-breakpoint
CREATE TABLE "recovery_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recovery_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recovery_reviewer_uq" UNIQUE("recovery_id","reviewer_id"),
	CONSTRAINT "recovery_decision_ck" CHECK ("recovery_approvals"."decision" in ('approve','reject'))
);
--> statement-breakpoint
ALTER TABLE "privileged_recoveries" ADD CONSTRAINT "privileged_recoveries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privileged_recoveries" ADD CONSTRAINT "privileged_recoveries_identity_id_auth_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."auth_identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privileged_recoveries" ADD CONSTRAINT "privileged_recoveries_challenge_id_auth_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."auth_challenges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_approvals" ADD CONSTRAINT "recovery_approvals_recovery_id_privileged_recoveries_id_fk" FOREIGN KEY ("recovery_id") REFERENCES "public"."privileged_recoveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_approvals" ADD CONSTRAINT "recovery_approvals_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;