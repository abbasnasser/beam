"""Solver feasibility, hard constraints, coverage and locks."""

from solver import solve

DAY = {"id": "day", "shiftType": "DAY", "startMinute": 480, "endMinute": 960, "spanMinutes": 480, "paidMinutes": 450}
NIGHT = {"id": "night", "shiftType": "NIGHT", "startMinute": 1320, "endMinute": 1800, "spanMinutes": 480, "paidMinutes": 480}


def days(n, first_weekday=1):
    return [{"date": f"2026-12-{i + 1:02d}", "weekday": (first_weekday + i) % 7} for i in range(n)]


def employees(n, **extra):
    return [{"id": f"e{i}", "eligible": True, "blockedDays": [], "minRestMinutes": 0, "preferredWeekdays": [], **extra} for i in range(n)]


def worked(result, employee_id):
    return sorted(a["date"] for a in result["assignments"] if a["employeeId"] == employee_id)


def base(**overrides):
    problem = {
        "days": days(7),
        "templates": [DAY],
        "employees": employees(3),
        "requirements": [],
        "locked": [],
        "timeLimitSeconds": 10,
    }
    problem.update(overrides)
    return problem


def test_feasible_roster_with_one_shift_per_day():
    result = solve(base(requirements=[{"date": "2026-12-02", "templateId": "day", "min": 2}]))
    assert result["status"] in ("OPTIMAL", "FEASIBLE")
    per_day = {}
    for a in result["assignments"]:
        per_day[(a["employeeId"], a["date"])] = per_day.get((a["employeeId"], a["date"]), 0) + 1
    assert max(per_day.values()) == 1
    assert sum(1 for a in result["assignments"] if a["date"] == "2026-12-02") >= 2


def test_blocked_days_and_ineligible_employees_get_no_shifts():
    emps = employees(2)
    emps[0]["blockedDays"] = [d["date"] for d in days(7)]  # always on leave
    emps[1]["eligible"] = False
    result = solve(base(employees=emps, requirements=[{"date": "2026-12-03", "templateId": "day", "min": 1}]))
    assert result["assignments"] == []
    assert result["shortages"][0]["short"] == 1  # shortage is reported, not hidden


def test_minimum_rest_between_nights_and_days_is_enforced():
    # Night ends 06:00 next day (1800-1440=360). Day starts 08:00, so rest is 2h. Require 11h.
    result = solve(
        base(
            templates=[NIGHT, DAY],
            employees=employees(1, minRestMinutes=11 * 60),
            days=days(2),
            requirements=[
                {"date": "2026-12-01", "templateId": "night", "min": 1},
                {"date": "2026-12-02", "templateId": "day", "min": 1},
            ],
        )
    )
    assert result["status"] in ("OPTIMAL", "FEASIBLE")
    tids = {a["date"]: a["templateId"] for a in result["assignments"]}
    # Both requirements cannot be met by the same person, so one is short.
    assert sum(s["short"] for s in result["shortages"]) == 1
    assert len(result["assignments"]) == 1
    assert tids


def test_maximum_consecutive_days_is_enforced():
    result = solve(
        base(
            employees=employees(1, maxConsecutiveDays=3),
            requirements=[{"date": f"2026-12-{d:02d}", "templateId": "day", "min": 1} for d in range(1, 8)],
        )
    )
    worked_days = worked(result, "e0")
    run = longest = 0
    previous = None
    for d in worked_days:
        run = run + 1 if previous and int(d[-2:]) == int(previous[-2:]) + 1 else 1
        longest = max(longest, run)
        previous = d
    assert longest <= 3


def test_monthly_maximum_minutes_is_enforced():
    result = solve(
        base(
            employees=employees(1, maxMonthlyMinutes=2 * 450),
            requirements=[{"date": f"2026-12-{d:02d}", "templateId": "day", "min": 1} for d in range(1, 8)],
        )
    )
    assert len(worked(result, "e0")) <= 2


def test_locked_assignments_are_kept_exactly():
    result = solve(
        base(
            locked=[{"employeeId": "e2", "date": "2026-12-04", "templateId": "day"}],
            requirements=[{"date": "2026-12-04", "templateId": "day", "min": 1}],
        )
    )
    assert {"employeeId": "e2", "date": "2026-12-04", "templateId": "day"} in result["assignments"]


def test_contradictory_locks_are_reported_as_infeasible():
    # The same employee is locked to a day they are blocked from.
    result = solve(
        base(
            employees=[{"id": "e0", "eligible": True, "blockedDays": ["2026-12-02"], "minRestMinutes": 0, "preferredWeekdays": []}],
            locked=[{"employeeId": "e0", "date": "2026-12-02", "templateId": "day"}],
        )
    )
    assert result["status"] == "INFEASIBLE"
    assert result["assignments"] == []


def test_fairness_spreads_night_shifts_when_it_can():
    requirements = [{"date": f"2026-12-{d:02d}", "templateId": "night", "min": 1} for d in range(1, 7)]
    result = solve(base(templates=[NIGHT], employees=employees(3), days=days(6), requirements=requirements))
    counts = result["stats"]["perEmployeeNight"]
    assert result["stats"]["nightShifts"]["max"] - result["stats"]["nightShifts"]["min"] <= 1
    assert sum(counts.values()) >= 6  # minimum met; extra cover is allowed when no maximum is set


def test_malformed_problem_is_rejected_with_a_message():
    try:
        solve({"days": days(1), "templates": [{"id": "x", "shiftType": "DAY"}], "employees": []})
    except ValueError as error:
        assert "startMinute" in str(error)
    else:
        raise AssertionError("expected ValueError")
