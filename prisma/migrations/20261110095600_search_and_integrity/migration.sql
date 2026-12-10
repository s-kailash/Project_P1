-- Full-text search: generated tsvector columns kept in sync by Postgres itself,
-- so application code can never forget to update the search index.
ALTER TABLE "incidents" DROP COLUMN "search_vector";
ALTER TABLE "incidents" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("description", '')), 'B')
) STORED;
CREATE INDEX "incidents_search_vector_idx" ON "incidents" USING GIN ("search_vector");

ALTER TABLE "comments" DROP COLUMN "search_vector";
ALTER TABLE "comments" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (
  to_tsvector('english', coalesce("content", ''))
) STORED;
CREATE INDEX "comments_search_vector_idx" ON "comments" USING GIN ("search_vector");

-- Tag filtering.
CREATE INDEX "incidents_tags_idx" ON "incidents" USING GIN ("tags");

-- Partial index for the outbox relay's hot query (unprocessed events only).
CREATE INDEX "outbox_events_pending_idx" ON "outbox_events" ("created_at") WHERE "processed_at" IS NULL;

-- The incident timeline is an append-only audit trail: enforce it in the database,
-- not just in application code. (Row deletes via ON DELETE CASCADE of the parent
-- incident are still possible because incidents are soft-deleted in practice.)
CREATE OR REPLACE FUNCTION prevent_incident_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'incident_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER incident_events_no_update
  BEFORE UPDATE ON "incident_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_incident_event_mutation();

-- Same guarantee for the audit log.
CREATE TRIGGER audit_logs_no_update
  BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION prevent_incident_event_mutation();
