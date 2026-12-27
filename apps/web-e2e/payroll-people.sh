set -eu
tenant=5c8d2e1f-4a7b-4c9d-9e1f-2a3b4c5d6e7f
payroll() {
  node /app/apps/payroll-nz/src/main.ts "$@"
}
load() {
  payroll "$1" import --tenant "$tenant" --by seed
}

payroll setup --tenant "$tenant" --time-zone Pacific/Auckland --name 'Example Bakery'
load employees <<CSV
employee,name,born,ird_number,ird_last_digits,ird_reference,bank_account,bank_last_digits,bank_reference
E1,Aroha Example,1990-05-05,given-and-valid,123,ird:invented,given-and-valid,4567,pay:invented
CSV
load employments <<CSV
employee,role,start,end,end_reason,continues_role,continues_start
E1,Baker,2026-08-03,none,none,none,none
CSV
load declarations <<CSV
employee,dated,received,tax_code,kiwisaver,kiwisaver_rate,esct_amount
E1,2026-08-03,2026-08-03,M,not-a-member,none,none
CSV
load terms <<CSV
employee,role,start,dated,pay_fixed_by,rate,rate_per,overtime_rate,pay_cycle,work_pattern,week_days,day_hours,agreed_by,agreed_on,holiday_region
E1,Baker,2026-08-03,2026-08-03,hour-or-piece,30.00,hour,none,weekly,mon=8 tue=8 wed=8 thu=8 fri=8,5,8,both,2026-07-27,otago
CSV
