"""
Deterministic roster solver (OR-Tools CP-SAT).

Hard constraints (never violated by the result):
  * at most one shift per employee per day
  * blocked days (leave, unavailability) and ineligible employees get no shifts
  * minimum rest between consecutive shifts
  * maximum consecutive working days
  * maximum paid minutes per month
  * locked assignments are kept exactly
  * headcount maximums

Input contract (all times are minutes from the start of the work date, in the
organization time zone; endMinute may exceed 1440 for overnight shifts):
  templates:    [{id, shiftType, startMinute, endMinute, spanMinutes, paidMinutes}]
  days:         [{date "YYYY-MM-DD", weekday 0..6}]
  employees:    [{id, eligible, jobTypeId?, blockedDays[], minRestMinutes,
                  maxConsecutiveDays?, maxMonthlyMinutes?, preferredWeekdays[]}]
  requirements: [{date, templateId, min, max?, jobTypeId?}]
  locked:       [{employeeId, date, templateId}]
  weights?:     {shortage, nightFairness, weekendFairness, hoursBalance, preference}
  timeLimitSeconds?: number

Soft objective (weights are configurable, lower total is better):
  * shortage of minimum headcount (heavily weighted: coverage comes first)
  * spread of night shifts between employees
  * spread of weekend shifts between employees
  * spread of paid hours between employees
  * preference hits (shifts on preferred weekdays, reward)

The solver never approves anything; it returns a proposal only.
"""

from __future__ import annotations

import time
from typing import Any

from ortools.sat.python import cp_model

DEFAULT_WEIGHTS = {
    "shortage": 1000,
    "nightFairness": 10,
    "weekendFairness": 10,
    "hoursBalance": 5,
    "preference": 2,
}

MINUTES_UNIT = 30  # Hour-balance is scored in half-hour units to keep the model small.
NIGHT_TYPES = {"NIGHT", "OVERNIGHT"}


class ProblemError(ValueError):
    """The request is malformed. Mapped to HTTP 400."""


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ProblemError(message)


def _validate(problem: dict[str, Any]) -> None:
    _require(isinstance(problem.get("days"), list) and problem["days"], "days is required")
    _require(isinstance(problem.get("templates"), list) and problem["templates"], "templates is required")
    _require(isinstance(problem.get("employees"), list), "employees is required")
    template_ids = {t["id"] for t in problem["templates"]}
    employee_ids = {e["id"] for e in problem["employees"]}
    dates = {d["date"] for d in problem["days"]}
    for t in problem["templates"]:
        _require("startMinute" in t and "endMinute" in t, f"template {t['id']} needs startMinute and endMinute")
        _require(0 < t["spanMinutes"] <= 24 * 60, f"template {t['id']} span must be 1..1440 minutes")
        _require(t["endMinute"] == t["startMinute"] + t["spanMinutes"], f"template {t['id']} end must equal start plus span")
        _require(t["paidMinutes"] >= 0, f"template {t['id']} paid minutes must be >= 0")
    for r in problem.get("requirements", []):
        _require(r["templateId"] in template_ids, "requirement references an unknown template")
        _require(r["date"] in dates, "requirement references a date outside the period")
        _require(r["min"] >= 0, "minimum headcount must be >= 0")
        if r.get("max") is not None:
            _require(r["max"] >= r["min"], "maximum headcount must be >= minimum headcount")
    for lock in problem.get("locked", []):
        _require(lock["employeeId"] in employee_ids, "locked assignment references an unknown employee")
        _require(lock["templateId"] in template_ids, "locked assignment references an unknown template")
        _require(lock["date"] in dates, "locked assignment references a date outside the period")


def solve(problem: dict[str, Any]) -> dict[str, Any]:
    _validate(problem)
    started = time.monotonic()
    weights = {**DEFAULT_WEIGHTS, **(problem.get("weights") or {})}
    time_limit = float(problem.get("timeLimitSeconds", 20))

    days = problem["days"]  # [{date, weekday}] in order
    templates = {t["id"]: t for t in problem["templates"]}
    employees = problem["employees"]
    requirements = problem.get("requirements", [])
    locked = {(l["employeeId"], l["date"], l["templateId"]) for l in problem.get("locked", [])}
    day_index = {d["date"]: i for i, d in enumerate(days)}

    model = cp_model.CpModel()

    # x[e, d, t]: employee e works template t on day d. Only created where it can be true.
    x: dict[tuple[str, str, str], cp_model.IntVar] = {}
    blocked_days: dict[str, set[str]] = {}
    eligible: dict[str, bool] = {}
    for e in employees:
        blocked_days[e["id"]] = set(e.get("blockedDays", []))
        eligible[e["id"]] = bool(e.get("eligible", True))
        for d in days:
            if not eligible[e["id"]] or d["date"] in blocked_days[e["id"]]:
                continue
            for t_id in templates:
                x[(e["id"], d["date"], t_id)] = model.NewBoolVar(f"x_{e['id']}_{d['date']}_{t_id}")

    def var(e_id: str, d: str, t_id: str):
        return x.get((e_id, d, t_id))

    # Hard: locked assignments are kept exactly.
    for key in locked:
        v = x.get(key)
        if v is None:
            # A lock that cannot be honoured (blocked day, ineligible employee) makes the problem infeasible.
            model.AddBoolOr([])
        else:
            model.Add(v == 1)

    # Hard: one shift per employee per day.
    for e in employees:
        for d in days:
            terms = [x[(e["id"], d["date"], t)] for t in templates if (e["id"], d["date"], t) in x]
            if len(terms) > 1:
                model.Add(sum(terms) <= 1)

    # Hard: minimum rest between a shift and the next day's shift.
    for e in employees:
        min_rest = int(e.get("minRestMinutes", 0))
        for i in range(len(days) - 1):
            d, nd = days[i]["date"], days[i + 1]["date"]
            for t_id, t in templates.items():
                for u_id, u in templates.items():
                    a, b = var(e["id"], d, t_id), var(e["id"], nd, u_id)
                    if a is None or b is None:
                        continue
                    gap = (1440 + u["startMinute"]) - t["endMinute"]
                    if gap < min_rest:
                        model.AddBoolOr([a.Not(), b.Not()])

    # Hard: maximum consecutive working days (sliding window).
    for e in employees:
        max_consec = e.get("maxConsecutiveDays")
        if max_consec is None:
            continue
        window = int(max_consec) + 1
        for start in range(0, len(days) - window + 1):
            terms = [v for d in days[start : start + window] for t in templates if (v := var(e["id"], d["date"], t)) is not None]
            if len(terms) >= window:
                model.Add(sum(terms) <= int(max_consec))

    # Hard: maximum paid minutes per month.
    for e in employees:
        max_minutes = e.get("maxMonthlyMinutes")
        if max_minutes is None:
            continue
        terms = [v * templates[t]["paidMinutes"] for (eid, _, t), v in x.items() if eid == e["id"]]
        if terms:
            model.Add(sum(terms) <= int(max_minutes))

    # Soft: headcount coverage. A requirement's shortage is penalised, never hidden.
    shortage_vars: list[tuple[dict[str, Any], cp_model.IntVar]] = []
    for r in requirements:
        matching = [
            e for e in employees
            if (r.get("jobTypeId") is None or e.get("jobTypeId") == r["jobTypeId"]) and eligible[e["id"]]
        ]
        contributors = [x[(e["id"], r["date"], r["templateId"])] for e in matching if (e["id"], r["date"], r["templateId"]) in x]
        shortage = model.NewIntVar(0, int(r["min"]), f"short_{len(shortage_vars)}")
        model.Add(sum(contributors) + shortage >= int(r["min"]))
        shortage_vars.append((r, shortage))
        if r.get("max") is not None and contributors:
            model.Add(sum(contributors) <= int(r["max"]))

    # Soft fairness and balance across eligible employees.
    eligible_ids = [e["id"] for e in employees if eligible[e["id"]]]
    night_ids = {t_id for t_id, t in templates.items() if t.get("shiftType") in NIGHT_TYPES}
    weekend_days = [d["date"] for d in days if d["weekday"] in (0, 6)]

    def spread(name: str, values: list[cp_model.LinearExpr]) -> cp_model.IntVar:
        if not values:
            return model.NewConstant(0)
        top = model.NewIntVar(0, 100000, f"{name}_max")
        bottom = model.NewIntVar(0, 100000, f"{name}_min")
        model.AddMaxEquality(top, values)
        model.AddMinEquality(bottom, values)
        gap = model.NewIntVar(0, 100000, f"{name}_gap")
        model.Add(gap == top - bottom)
        return gap

    night_load = [sum(x[(i, d["date"], t)] for d in days for t in night_ids if (i, d["date"], t) in x) for i in eligible_ids]
    weekend_load = [sum(x[(i, d, t)] for d in weekend_days for t in templates if (i, d, t) in x) for i in eligible_ids]
    hours_load = [
        sum((templates[t]["paidMinutes"] // MINUTES_UNIT) * v for (eid, _, t), v in x.items() if eid == i)
        for i in eligible_ids
    ]
    night_gap = spread("night", night_load) if eligible_ids else model.NewConstant(0)
    weekend_gap = spread("weekend", weekend_load) if eligible_ids else model.NewConstant(0)
    hours_gap = spread("hours", hours_load) if eligible_ids else model.NewConstant(0)

    preference_terms = []
    for e in employees:
        preferred = set(e.get("preferredWeekdays", []))
        if not preferred:
            continue
        for d in days:
            if d["weekday"] in preferred:
                preference_terms += [x[(e["id"], d["date"], t)] for t in templates if (e["id"], d["date"], t) in x]

    shortage_total = sum(s for _, s in shortage_vars) if shortage_vars else 0
    objective = (
        weights["shortage"] * shortage_total
        + weights["nightFairness"] * night_gap
        + weights["weekendFairness"] * weekend_gap
        + weights["hoursBalance"] * hours_gap
        - weights["preference"] * (sum(preference_terms) if preference_terms else 0)
    )
    model.Minimize(objective)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_workers = 8
    status = solver.Solve(model)
    elapsed_ms = int((time.monotonic() - started) * 1000)

    status_name = solver.StatusName(status)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {
            "status": "INFEASIBLE" if status == cp_model.INFEASIBLE else status_name,
            "durationMs": elapsed_ms,
            "assignments": [],
            "shortages": [],
            "unassignedEmployeeIds": [],
            "stats": {},
            "objective": None,
            "message": "No roster satisfies the hard constraints with the locked assignments and rules provided.",
        }

    assignments = [
        {"employeeId": e_id, "date": d, "templateId": t}
        for (e_id, d, t), v in x.items()
        if solver.Value(v) == 1
    ]
    assignments.sort(key=lambda a: (a["date"], a["employeeId"]))
    shortages = [
        {"date": r["date"], "templateId": r["templateId"], "jobTypeId": r.get("jobTypeId"),
         "required": int(r["min"]), "short": int(solver.Value(s))}
        for r, s in shortage_vars if solver.Value(s) > 0
    ]
    assigned_ids = {a["employeeId"] for a in assignments}
    per_employee_night = {i: 0 for i in eligible_ids}
    per_employee_weekend = {i: 0 for i in eligible_ids}
    per_employee_minutes = {i: 0 for i in eligible_ids}
    for a in assignments:
        t = templates[a["templateId"]]
        per_employee_minutes[a["employeeId"]] += t["paidMinutes"]
        if a["templateId"] in night_ids:
            per_employee_night[a["employeeId"]] += 1
        if a["date"] in weekend_days:
            per_employee_weekend[a["employeeId"]] += 1

    def summary(values: dict[str, int]) -> dict[str, int]:
        if not values:
            return {"min": 0, "max": 0}
        return {"min": min(values.values()), "max": max(values.values())}

    return {
        "status": status_name,
        "durationMs": elapsed_ms,
        "objective": solver.ObjectiveValue(),
        "assignments": assignments,
        "shortages": shortages,
        "unassignedEmployeeIds": sorted(set(eligible_ids) - assigned_ids),
        "stats": {
            "nightShifts": summary(per_employee_night),
            "weekendShifts": summary(per_employee_weekend),
            "paidMinutes": summary(per_employee_minutes),
            "perEmployeeNight": per_employee_night,
            "perEmployeeWeekend": per_employee_weekend,
            "perEmployeeMinutes": per_employee_minutes,
        },
        "message": None,
    }
