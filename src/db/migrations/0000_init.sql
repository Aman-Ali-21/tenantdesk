-- Installed by "pnpm db:setup". This line does nothing then, and fails clearly if setup was skipped.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
-- Tables created by later migrations become usable by the app without a grant in each one.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tenantdesk_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO tenantdesk_app;
