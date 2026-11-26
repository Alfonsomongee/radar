-- Security advisors (2026-11-13):
-- 1) pf_audit() is a SECURITY DEFINER trigger function that anon/authenticated could call through
--    /rest/v1/rpc/pf_audit. Trigger functions do not need EXECUTE at fire time, so revoking it
--    changes nothing for the audit trail.
-- 2) pf_analyses_immutable() had a role-mutable search_path.
revoke execute on function public.pf_audit() from public, anon, authenticated;
alter function public.pf_analyses_immutable() set search_path = '';
