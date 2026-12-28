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
