export const paidElsewhereReason = 'was paid for this period another way';

export const approvedRun = (run: string) =>
  `EXISTS (SELECT FROM pay_run_approvals v WHERE v.tenant_id = ${run}.tenant_id AND v.run_id = ${run}.id)`;

export const draftCorrection = (run: string) =>
  `(NOT ${approvedRun(run)} AND EXISTS (SELECT FROM pay_run_approvals w WHERE w.tenant_id = ${run}.tenant_id AND w.run_id = ${run}.replaces))`;

export const replacedRun = (run: string) =>
  `EXISTS (SELECT FROM pay_runs n WHERE n.tenant_id = ${run}.tenant_id AND n.replaces = ${run}.id
     AND (${approvedRun('n')} OR NOT ${approvedRun(run)}))`;

export const correctionOf = (run: string) =>
  `(SELECT n.id FROM pay_runs n WHERE n.tenant_id = ${run}.tenant_id AND n.replaces = ${run}.id AND ${approvedRun(run)}
     AND NOT ${approvedRun('n')})`;

export const takenBackReason = 'was left out, and the record that they were paid for this period another way has since been taken back';

export const yesTakenBack = (left: string, run: string) =>
  `(${left}.reason = '${paidElsewhereReason}' AND EXISTS (SELECT FROM pay_elsewhere e
     WHERE e.tenant_id = ${left}.tenant_id AND e.employment_id = ${left}.employment_id
       AND e.period_from = ${run}.period_from AND e.period_to = ${run}.period_to
       AND e.record IS NULL AND e.recorded_at > ${run}.calculated_at
       AND NOT EXISTS (SELECT FROM pay_elsewhere n WHERE n.tenant_id = e.tenant_id AND n.replaces = e.id)))`;

export const missedEnd = (run: string, employment: string) =>
  `(${employment}.ends <= ${run}.period_to
     AND COALESCE((SELECT v.approved_at FROM pay_run_approvals v WHERE v.tenant_id = ${run}.tenant_id AND v.run_id = ${run}.id),
       ${run}.calculated_at) <= ${employment}.ends_recorded_at
     AND (EXISTS (SELECT FROM pay_run_pays p WHERE p.tenant_id = ${run}.tenant_id AND p.run_id = ${run}.id AND p.employment_id = ${employment}.id)
       OR (${employment}.ends >= ${run}.period_from AND ${employment}.id = ANY(${run}.without_hours))))`;
