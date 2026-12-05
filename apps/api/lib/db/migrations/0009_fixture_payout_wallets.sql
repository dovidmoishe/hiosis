CREATE TABLE "fixture_payout_wallets" (
	"participant_id" uuid PRIMARY KEY NOT NULL,
	"wallet_account_id" uuid NOT NULL,
	"selected_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fixture_payout_wallets" ADD CONSTRAINT "fixture_payout_wallets_participant_id_match_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."match_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_payout_wallets" ADD CONSTRAINT "fixture_payout_wallets_wallet_account_id_wallet_accounts_id_fk" FOREIGN KEY ("wallet_account_id") REFERENCES "public"."wallet_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_payout_wallets" ADD CONSTRAINT "fixture_payout_wallets_selected_by_users_id_fk" FOREIGN KEY ("selected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;