-- A person opening an invite link does not know the organisation yet, so row-level security would
-- hide the invite. This runs with the owner's rights and reveals only the organisation's ID.
CREATE FUNCTION find_invite_org_id(invite_token_hash text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog
  AS $$ SELECT org_id FROM public.invites WHERE token_hash = invite_token_hash $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION find_invite_org_id(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION find_invite_org_id(text) TO tenantdesk_app;
