-- Additive only: a new table. Preview builds share the production DB, so the old code must keep working.
CREATE TABLE "workout_moves" (
	"id" serial PRIMARY KEY NOT NULL,
	"workout_id" integer NOT NULL,
	"from_date" date,
	"to_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workout_moves" ADD CONSTRAINT "workout_moves_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workout_moves_from_idx" ON "workout_moves" USING btree ("workout_id","from_date");--> statement-breakpoint
CREATE INDEX "workout_moves_to_idx" ON "workout_moves" USING btree ("to_date");