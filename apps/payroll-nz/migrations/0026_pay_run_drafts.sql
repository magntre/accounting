CREATE FUNCTION is_draft_correction(tenant uuid, run uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM pay_runs r
    JOIN pay_run_approvals b ON b.tenant_id = r.tenant_id AND b.run_id = r.replaces
    WHERE r.tenant_id = tenant AND r.id = run
      AND NOT EXISTS (SELECT FROM pay_run_approvals a WHERE a.tenant_id = r.tenant_id AND a.run_id = r.id))
$$;

CREATE FUNCTION refuse_change_but_throwing_away_a_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF is_draft_correction(OLD.tenant_id, (to_jsonb(OLD)->>TG_ARGV[0])::uuid) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME;
END $$;

DROP TRIGGER keep ON pay_runs;
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_runs
  FOR EACH ROW EXECUTE FUNCTION refuse_change_but_throwing_away_a_draft('id');

DROP TRIGGER keep ON pay_run_pays;
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_pays
  FOR EACH ROW EXECUTE FUNCTION refuse_change_but_throwing_away_a_draft('run_id');

GRANT DELETE ON pay_runs, pay_run_pays TO payroll_nz_server;
