-- Additive only: a new table and two nullable columns. Preview builds share the production DB, so the old code must keep working.
-- Existing exercises are linked to the library by name at runtime (lib/library.ts), without changing their tip or media_id.
CREATE TABLE "exercise_library" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"tip" text,
	"media_id" text,
	"short_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exercises" ADD COLUMN "library_id" integer;--> statement-breakpoint
ALTER TABLE "exercises" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "exercise_library" ADD CONSTRAINT "exercise_library_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exercise_library_user_name_idx" ON "exercise_library" USING btree ("user_id","name");--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_library_id_exercise_library_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."exercise_library"("id") ON DELETE set null ON UPDATE no action;