# Workspace API

All endpoints live under `/api/workspaces/{orgSlug}`. `orgSlug` is only a hint: the caller's active membership is checked on every request, and non-members get 404. Responses are `{ "data": ... }`; errors are `{ "error": { "code", "message" } }`. Every mutation is permission-checked and audited on the server.

Sign in first with the session cookie (`/api/auth/*`). JSON bodies use `Content-Type: application/json`; the attendance upload is `multipart/form-data`.

| Method | Path                                                                              | Purpose                                                                                                     |
| ------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GET    | `/api/workspaces/{orgSlug}/attendance/{importId}`                                 | Review data: latest reconciliation, records, discrepancies, approvals                                       |
| POST   | `/api/workspaces/{orgSlug}/attendance/discrepancies/{discrepancyId}/resolve`      | Resolve a discrepancy with a note                                                                           |
| POST   | `/api/workspaces/{orgSlug}/attendance/reconciliations/{reconciliationId}/approve` | Approve (not the submitter)                                                                                 |
| POST   | `/api/workspaces/{orgSlug}/attendance/reconciliations/{reconciliationId}/return`  | Return with a required reason                                                                               |
| POST   | `/api/workspaces/{orgSlug}/attendance/reconciliations/{reconciliationId}/submit`  | Submit a reconciliation for approval                                                                        |
| GET    | `/api/workspaces/{orgSlug}/attendance`                                            | List attendance imports, or upload a JPG, PNG or CSV (multipart: employeeId, periodYear, periodMonth, file) |
| POST   | `/api/workspaces/{orgSlug}/attendance`                                            | List attendance imports, or upload a JPG, PNG or CSV (multipart: employeeId, periodYear, periodMonth, file) |
| GET    | `/api/workspaces/{orgSlug}/employees/{employeeId}/availability`                   | Read (GET) or save (PUT) availability and hour limits                                                       |
| PUT    | `/api/workspaces/{orgSlug}/employees/{employeeId}/availability`                   | Read (GET) or save (PUT) availability and hour limits                                                       |
| PATCH  | `/api/workspaces/{orgSlug}/leave-requests/{leaveId}`                              | Approve or reject leave (`decision`)                                                                        |
| GET    | `/api/workspaces/{orgSlug}/leave-requests`                                        | List leave requests or create one for an employee                                                           |
| POST   | `/api/workspaces/{orgSlug}/leave-requests`                                        | List leave requests or create one for an employee                                                           |
| GET    | `/api/workspaces/{orgSlug}/me/schedule`                                           | The signed-in employee's published shifts (`?year=&month=`)                                                 |
| GET    | `/api/workspaces/{orgSlug}/members`                                               | List workspace members                                                                                      |
| GET    | `/api/workspaces/{orgSlug}/payroll/attendance`                                    | Approved attendance only (`?employeeId=&year=&month=`); payroll's only attendance source                    |
| POST   | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/approve`                        | Approve (a different user than the submitter)                                                               |
| DELETE | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/assignments/{assignmentId}`     | Remove a shift (DELETE) or lock/unlock it (PATCH `locked`)                                                  |
| PATCH  | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/assignments/{assignmentId}`     | Remove a shift (DELETE) or lock/unlock it (PATCH `locked`)                                                  |
| POST   | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/assignments`                    | Add a shift; checked against rest, leave, availability and hours                                            |
| POST   | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/publish`                        | Publish an approved schedule                                                                                |
| POST   | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/return`                         | Return to the author with a comment                                                                         |
| POST   | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/revise`                         | Copy a published schedule into a new draft                                                                  |
| GET    | `/api/workspaces/{orgSlug}/schedules/{scheduleId}`                                | Schedule with assignments, coverage and conflicts                                                           |
| POST   | `/api/workspaces/{orgSlug}/schedules/{scheduleId}/submit`                         | Submit a draft for approval                                                                                 |
| GET    | `/api/workspaces/{orgSlug}/schedules`                                             | List schedules (`?departmentId=`) or create a monthly draft                                                 |
| POST   | `/api/workspaces/{orgSlug}/schedules`                                             | List schedules (`?departmentId=`) or create a monthly draft                                                 |
| GET    | `/api/workspaces/{orgSlug}/settings`                                              | Organization settings (read, update)                                                                        |
| PATCH  | `/api/workspaces/{orgSlug}/settings`                                              | Organization settings (read, update)                                                                        |
| PATCH  | `/api/workspaces/{orgSlug}/shift-templates/{templateId}`                          | Activate or deactivate a template (`status`)                                                                |
| GET    | `/api/workspaces/{orgSlug}/shift-templates`                                       | List or create shift templates                                                                              |
| POST   | `/api/workspaces/{orgSlug}/shift-templates`                                       | List or create shift templates                                                                              |

AI analysis runs only in the background worker (`scripts/attendance-worker.ts`), never in a request. Only approved attendance is visible to payroll.
