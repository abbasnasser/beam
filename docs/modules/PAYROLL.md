# Payroll

One run per organization and month. A run is calculated from salaries, compensation
components, approved leave and approved attendance, reviewed, approved by a second
person and then locked.

## Workflow

`DRAFT` → `PENDING_APPROVAL` → `APPROVED`, or back through `RETURNED`.

- **Preparer** (`payroll:prepare`): calculates, adjusts, excludes and submits.
- **Approver** (`payroll:approve`): approves or returns with a reason. The person who
  submitted a run cannot approve it.
- Submit and approve calculate the run again in memory. If a salary, attendance record,
  leave request, component or pay rule changed since, they refuse, and the run must be
  recalculated.
- An approved run is final. Database triggers reject any change to it. Corrections go
  into a later month as an adjustment.
- Only an approved run can be exported (`payroll:export`).

`payroll:view` shows every amount in a run, whatever compensation permissions the person has.

## Pay rules

Each organization sets these before its first run. There are no defaults.

| Rule                       | Effect                                                                   |
| -------------------------- | ------------------------------------------------------------------------ |
| Overtime multiplier        | Times the hourly rate. 0 means overtime is reported but not paid.        |
| Monthly staff missing work | Pay in full, deduct missed shifts, or deduct missed shifts and lateness. |
| Approved leave paid        | For monthly staff. If not, each calendar day of leave is deducted.       |
| Prorate fixed components   | Whether a fixed amount is reduced when it covers only part of the month. |

## Calculation

- **Monthly**: the salary, prorated by calendar days for hires, leavers and salary changes.
- **Hourly**: scheduled paid time (breaks excluded) of worked shifts, less late arrival and
  early departure as measured by the attendance review.
- **Daily**: the number of days worked.
- **Custom**: like monthly, but attendance and overtime never change it.
- **Hourly rate** of a monthly salary: the salary divided by the organization's standard
  monthly hours. A daily rate is divided by the standard daily hours.
- **Overtime**: the overtime minutes of the approved attendance review.
- **Absence**: a scheduled shift with no punches and no approved leave. Absence, lateness and
  unpaid leave together never exceed the base pay.
- **Components**: percentages, multipliers and `base_amount` in formulas use the base pay
  earned while the component was assigned, before absence and overtime. The formula rule in
  force on the last assigned day of the month applies.
- Every line is rounded half up to two decimals, and totals are sums of rounded lines.
- Currencies are never converted or added together.

## Issues

`BLOCKING` issues (no salary, attendance not approved, mixed currencies, a formula that
fails, negative net pay) must be fixed, or the employee excluded, before submitting.
`WARNING` issues are not paid or deducted automatically, so the reviewer decides: a missing
punch, unscheduled attendance, leave of hourly and daily staff, a suspended employee, or a
schedule that changed after the attendance was approved. Use an adjustment to pay or deduct them.

## Not included

- Tax and social security. Components carry their `taxable` flag into the run, but nothing is
  calculated from it.
- Payslips for employees (self-service portal phase).
- Payment files and recording that a run was paid.
