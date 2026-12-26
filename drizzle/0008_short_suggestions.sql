-- Additive only: one nullable column. Preview builds share the production DB.
ALTER TABLE "exercise_library" ADD COLUMN "suggested_short_url" text;