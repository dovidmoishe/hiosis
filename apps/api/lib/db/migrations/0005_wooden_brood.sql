CREATE TABLE "staff_auth_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_auth_challenges_challenge_unique" UNIQUE("challenge")
);
--> statement-breakpoint
CREATE TABLE "staff_passkey_counters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_id" text NOT NULL,
	"public_key_hash" text NOT NULL,
	"counter" bigint NOT NULL,
	CONSTRAINT "staff_counter_credential_uq" UNIQUE("user_id","credential_id"),
	CONSTRAINT "staff_counter_ck" CHECK ("staff_passkey_counters"."counter" >= 0)
);
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "staff_verified_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_auth_challenges" ADD CONSTRAINT "staff_auth_challenges_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_passkey_counters" ADD CONSTRAINT "staff_passkey_counters_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_challenge_session_idx" ON "staff_auth_challenges" USING btree ("session_id");