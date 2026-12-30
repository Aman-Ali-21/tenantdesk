-- Read the settings made by src/db/tenant.ts. Without a setting they return null, which matches
-- no row. A setting from an earlier transaction reads as an empty string, not as null.
CREATE FUNCTION current_org_id() RETURNS uuid
  LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.org_id', true), '')::uuid;
--> statement-breakpoint
CREATE FUNCTION current_app_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.user_id', true), '')::uuid;
