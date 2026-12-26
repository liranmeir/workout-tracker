-- Additive: shared library. A user entry can follow the admin's entry with the same exercise;
-- its own non-empty fields override the shared ones for that user only.
ALTER TABLE "exercise_library" ADD COLUMN "shared_id" integer;--> statement-breakpoint
ALTER TABLE "exercise_library" ADD CONSTRAINT "exercise_library_shared_id_exercise_library_id_fk" FOREIGN KEY ("shared_id") REFERENCES "public"."exercise_library"("id") ON DELETE set null ON UPDATE no action;