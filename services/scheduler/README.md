# ShiftPay scheduler (CP-SAT sidecar)

Proposes monthly rosters with Google OR-Tools CP-SAT. It only proposes: the Next.js
app validates every proposal with the same rules before saving it, and nothing is
approved or published automatically.

## Run

```bash
cd services/scheduler
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
export SCHEDULER_TOKEN="$(openssl rand -hex 24)"   # must match the app's SCHEDULER_TOKEN
python server.py                                    # listens on 127.0.0.1:8001
```

The app reads `SCHEDULER_URL` (default `http://127.0.0.1:8001`) and `SCHEDULER_TOKEN`
(at least 16 characters). Requests without the matching `X-Scheduler-Token` header are rejected.

## Endpoints

- `GET /healthz`: liveness.
- `POST /v1/solve`: body is a problem (templates, days, employees, requirements, locks,
  weights). Returns `status` (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `UNKNOWN`, `MODEL_INVALID`),
  `assignments`, `shortages`, `unassignedEmployeeIds`, `stats` and `objective`.

## Tests

```bash
python -m pytest -q
```

## Limits

- Bodies larger than 2 MB are rejected.
- Each solve has a time limit (default 20 s). Results are the best found within it.
- Hard rules: one shift per day, blocked or leave days, minimum rest, maximum
  consecutive days, monthly maximum minutes, eligibility, locked shifts. Staffing
  shortages are penalised, not forbidden.
