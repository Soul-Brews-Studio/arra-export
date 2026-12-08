CREATE TABLE IF NOT EXISTS export_jobs (
  id text PRIMARY KEY NOT NULL, collection text NOT NULL, format text NOT NULL, timestamp integer NOT NULL, status text NOT NULL,
  tenant_id text DEFAULT 'default' NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_export_jobs_timestamp ON export_jobs (timestamp);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_export_jobs_tenant_timestamp ON export_jobs (tenant_id, timestamp);
