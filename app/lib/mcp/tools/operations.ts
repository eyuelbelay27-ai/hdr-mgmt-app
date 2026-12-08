import { canSeePage, canSeeTab } from "@/lib/permissions";
import { addisTimeLabel } from "@/lib/pulseclock/time";
import { commissionPay, grossPay, netPay, overtimePay, salaryPay, type PayrollRow } from "@/lib/payroll/calc";
import { currentPayrollMonth, parsePayrollMonth, payrollMonthLabel } from "@/lib/payroll/month";
import type { WsState } from "@/lib/workshop/store";
import type { McpTool } from "./types";
import { ToolInputError } from "./types";
import { LIMIT, OFFSET, addisToday, both, dayStart, ec, ecMonth, ecMonthLabel, gDate, int, iso, n, oneOf, str, thisEcMonth } from "./util";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ---------------- Attendance (PulseClock) ----------------
export const attendanceReport: McpTool = {
  name: "attendance_report",
  title: "Attendance report",
  description:
    "PulseClock attendance. With 'date' (Gregorian YYYY-MM-DD, default today): each employee's status that day (present / late / on leave / absent / not yet in / day off) with check-in and check-out times. With 'month' (Ethiopian YYYY-MM): per employee, working days, days present, late, left early, on leave and absent.",
  inputSchema: {
    type: "object",
    properties: {
      date: { type: "string", description: "Gregorian YYYY-MM-DD." },
      month: { type: "string", description: "Ethiopian month YYYY-MM, e.g. 2019-03." },
    },
    additionalProperties: false,
  },
  denied: (c) =>
    !c.allowAttendance ? "This token isn't allowed to read attendance. Tick \"Allow attendance reports\" on the token."
      : canSeePage(c.user, "pulseclock") ? null : "This user can't see PulseClock.",
  async run({ db }, args) {
    const s = await db.pulseSettings.findUnique({ where: { id: "singleton" } });
    const rules = { start: s?.shiftStartMin ?? 510, end: s?.shiftEndMin ?? 1050, grace: s?.graceMin ?? 30, days: (s?.workDays ?? "1,2,3,4,5,6").split(",").map(Number) };
    const shift = `${Math.floor(rules.start / 60)}:${String(rules.start % 60).padStart(2, "0")}–${Math.floor(rules.end / 60)}:${String(rules.end % 60).padStart(2, "0")}, late after ${rules.grace} min grace`;
    const today = addisToday();
    const employees = await db.pulseEmployee.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true } });

    if (args.month !== undefined) {
      const m = ecMonth(args, "month")!;
      const last = m.to < today ? m.to : today;
      if (m.from > today) throw new ToolInputError("That month hasn't started yet.");
      const [att, leave, hol] = await Promise.all([
        db.pulseAttendance.findMany({ where: { workDate: { gte: dayStart(m.from), lte: dayStart(last) } } }),
        db.pulseLeave.findMany({ where: { date: { gte: dayStart(m.from), lte: dayStart(last) } } }),
        db.pulseHoliday.findMany({ where: { date: { gte: dayStart(m.from), lte: dayStart(last) } } }),
      ]);
      const holidays = new Set(hol.map((h) => iso(h.date)));
      const workDates: string[] = [];
      for (let t = dayStart(m.from).getTime(); t <= dayStart(last).getTime(); t += 86_400_000) {
        const d = new Date(t);
        if (rules.days.includes(d.getUTCDay()) && !holidays.has(iso(d))) workDates.push(iso(d)!);
      }
      const work = new Set(workDates);
      return {
        month: ecMonthLabel(m.y, m.m),
        upTo: { gregorian: last, ethiopian: ec(last) },
        shift,
        workingDays: workDates.length,
        holidays: hol.map((h) => ({ date: both(h.date), reason: h.reason })),
        employees: employees.map((e) => {
          const mine = att.filter((a) => a.employeeId === e.id && a.checkInAt && work.has(iso(a.workDate)!));
          const leaveDays = leave.filter((l) => l.employeeId === e.id && work.has(iso(l.date)!)).length;
          return {
            name: e.name,
            role: e.role,
            present: mine.length,
            late: mine.filter((a) => a.late).length,
            leftEarly: mine.filter((a) => a.early).length,
            onLeave: leaveDays,
            absent: Math.max(0, workDates.length - mine.length - leaveDays - (work.has(today) && !mine.some((a) => iso(a.workDate) === today) ? 1 : 0)),
          };
        }),
      };
    }

    const date = iso(gDate(args, "date") ?? dayStart(today))!;
    const wd = dayStart(date);
    const [att, leave, hol] = await Promise.all([
      db.pulseAttendance.findMany({ where: { workDate: wd } }),
      db.pulseLeave.findMany({ where: { date: wd } }),
      db.pulseHoliday.findUnique({ where: { date: wd } }),
    ]);
    const workDay = rules.days.includes(wd.getUTCDay()) && !hol;
    const rows = employees.map((e) => {
      const a = att.find((x) => x.employeeId === e.id);
      const l = leave.find((x) => x.employeeId === e.id);
      const status = a?.checkInAt ? (a.late ? "late" : "present") : l ? "on leave" : !workDay ? "day off" : date === today ? "not checked in yet" : "absent";
      return {
        name: e.name,
        role: e.role,
        status,
        checkIn: a?.checkInAt ? addisTimeLabel(a.checkInAt) : null,
        checkOut: a?.checkOutAt ? addisTimeLabel(a.checkOutAt) : null,
        leftEarly: a?.early ?? false,
        leaveReason: l?.reason ?? null,
        corrected: a?.source === "admin-correction",
      };
    });
    const count = (st: string) => rows.filter((r) => r.status === st).length;
    return {
      date: { gregorian: date, ethiopian: ec(date), weekday: WEEKDAYS[wd.getUTCDay()] },
      shift,
      holiday: hol?.reason ?? null,
      workDay,
      summary: { employees: rows.length, present: count("present") + count("late"), late: count("late"), onLeave: count("on leave"), absent: count("absent"), notYetIn: count("not checked in yet") },
      employees: rows,
    };
  },
};

// ---------------- Inventory ----------------
export const inventoryStock: McpTool = {
  name: "inventory_stock",
  title: "Inventory stock",
  description: "Current stock on hand per material (stock in minus stock out), optionally filtered by name, plus the most recent stock movements with source and job.",
  inputSchema: {
    type: "object",
    properties: { search: { type: "string", description: "Part of a material name." }, recentMovements: { type: "integer", minimum: 0, maximum: 200, description: "How many recent movements (default 30)." } },
    additionalProperties: false,
  },
  denied: (c) => (canSeePage(c.user, "inventory") ? null : "This user can't see Inventory."),
  async run({ db }, args) {
    const q = str(args, "search")?.toLowerCase();
    const recent = int(args, "recentMovements", 30, 0, 200);
    const entries = await db.inventoryEntry.findMany({ include: { material: { select: { name: true } } } });
    const map = new Map<string, { material: string; unit: string | null; onHand: number }>();
    for (const e of entries) {
      const key = e.materialId ?? `name:${e.itemName}`;
      const d = (e.direction === "in" ? 1 : -1) * n(e.qty);
      const cur = map.get(key);
      if (cur) cur.onHand = n(cur.onHand + d);
      else map.set(key, { material: e.material?.name ?? e.itemName, unit: e.unit, onHand: n(d) });
    }
    const stock = Array.from(map.values()).filter((s) => !q || s.material.toLowerCase().includes(q)).sort((a, b) => a.material.localeCompare(b.material));
    const moves = recent
      ? await db.inventoryEntry.findMany({ orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: recent, include: { job: { select: { jobNumber: true, clientName: true } } } })
      : [];
    return {
      materials: stock.length,
      stock,
      recentMovements: moves.map((m) => ({ date: both(m.date), direction: m.direction, item: m.itemName, qty: n(m.qty), unit: m.unit, source: m.source, note: m.note, job: m.job ? `${m.job.jobNumber} — ${m.job.clientName}` : null, by: m.createdBy })),
    };
  },
};

// ---------------- Purchase orders ----------------
export const purchaseOrders: McpTool = {
  name: "purchase_orders",
  title: "Purchase orders",
  description: "Purchase orders (newest first) with status, purchaser, item, quantity, total, who approved and whether audited, plus count and total per status.",
  inputSchema: {
    type: "object",
    properties: { status: { type: "string", enum: ["Pending", "Approved", "Rejected"] }, limit: LIMIT, offset: OFFSET },
    additionalProperties: false,
  },
  denied: (c) => (canSeeTab(c.user, "dash_purchaseOrders") ? null : "This user can't see Purchase Orders."),
  async run({ db }, args) {
    const status = oneOf(args, "status", ["Pending", "Approved", "Rejected"] as const);
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const [groups, rows] = await Promise.all([
      db.purchaseOrder.groupBy({ by: ["status"], _count: { _all: true }, _sum: { total: true } }),
      db.purchaseOrder.findMany({ where: status ? { status } : {}, orderBy: { createdAt: "desc" }, skip: offset, take: limit }),
    ]);
    return {
      byStatus: groups.map((g) => ({ status: g.status, count: g._count._all, total: n(g._sum.total) })),
      returned: rows.length,
      orders: rows.map((p) => ({ poNumber: p.poNumber, status: p.status, date: both(p.date), purchaser: p.purchaser, item: p.item, description: p.description, qty: n(p.qty), unit: p.unit, price: n(p.price), total: n(p.total), approvedBy: p.approvedBy, audited: p.audited, note: p.note })),
    };
  },
};

// ---------------- Workshop Schedule ----------------
export const workshopSchedule: McpTool = {
  name: "workshop_schedule",
  title: "Workshop schedule",
  description: "Workshop Schedule for a range of days (default: today + next 6 days): which jobs are in production and installation each day and shift, plus jobs due in that range.",
  inputSchema: {
    type: "object",
    properties: { from: { type: "string", description: "Gregorian YYYY-MM-DD (default today)." }, days: { type: "integer", minimum: 1, maximum: 60, description: "How many days (default 7)." } },
    additionalProperties: false,
  },
  denied: (c) => (canSeePage(c.user, "workshop") ? null : "This user can't see the Workshop Schedule."),
  async run({ db }, args) {
    const from = iso(gDate(args, "from") ?? dayStart(addisToday()))!;
    const days = int(args, "days", 7, 1, 60);
    const to = iso(new Date(dayStart(from).getTime() + (days - 1) * 86_400_000))!;
    const row = await db.workshopStore.findUnique({ where: { id: "main" } });
    let state: WsState | null = null;
    try { state = row ? (JSON.parse(row.data) as WsState) : null; } catch { state = null; }
    if (!state) return { from, to, days: [], note: "The schedule is empty." };
    const jobs = new Map(state.jobs.map((j) => [j.id, j]));
    const label = (id: string) => { const j = jobs.get(id); return j ? `${j.appNo ? j.appNo + " · " : ""}${j.name} (${j.customer})` : "(deleted job)"; };
    const byDate: Record<string, { production: string[]; installation: string[] }> = {};
    for (const e of state.entries) {
      if (e.date < from || e.date > to) continue;
      const d = (byDate[e.date] ??= { production: [], installation: [] });
      (e.stage === "prod" ? d.production : d.installation).push(`${label(e.job)}${e.shift === "ot" ? " [overtime]" : ""}`);
    }
    return {
      from: { gregorian: from, ethiopian: ec(from) },
      to: { gregorian: to, ethiopian: ec(to) },
      days: Object.keys(byDate).sort().map((d) => ({ date: { gregorian: d, ethiopian: ec(d), weekday: WEEKDAYS[dayStart(d).getUTCDay()] }, ...byDate[d] })),
      dueInRange: state.jobs.filter((j) => j.due >= from && j.due <= to).map((j) => ({ job: label(j.id), rep: j.rep, due: { gregorian: j.due, ethiopian: ec(j.due) }, notes: j.notes })),
    };
  },
};

// ---------------- Payroll ----------------
export const payrollReport: McpTool = {
  name: "payroll_report",
  title: "Payroll report",
  description: "Monthly payroll for an Ethiopian month (YYYY-MM, Meskerem=01 … Nehase=12; default this month): each employee's salary, overtime pay, commission, debt repayment, deductions, gross and net pay, plus totals.",
  inputSchema: { type: "object", properties: { month: { type: "string", description: "Ethiopian month YYYY-MM, e.g. 2019-03." } }, additionalProperties: false },
  denied: (c) => (canSeePage(c.user, "payroll") ? null : "This user can't see Payroll."),
  async run({ db }, args) {
    const raw = str(args, "month", 7);
    const pm = raw ? parsePayrollMonth(raw) : currentPayrollMonth();
    if (!pm) throw new ToolInputError('"month" must be an Ethiopian month like 2019-03 (Meskerem=01 … Nehase=12).');
    const [entries, deductions, activeEmployees] = await Promise.all([
      db.payrollEntry.findMany({ where: { year: pm.year, month: pm.month }, include: { employee: { select: { name: true, bankName: true } }, commissions: true } }),
      db.payrollDeduction.findMany({ where: { year: pm.year, month: pm.month } }),
      db.payrollEmployee.findMany({ where: { active: true }, select: { id: true, name: true, salary: true } }),
    ]);
    const rows = entries
      .map((e) => {
        const ded = deductions.filter((d) => d.employeeId === e.employeeId);
        const row: PayrollRow = {
          salary: n(e.salary), hoursPerMonth: n(e.hoursPerMonth),
          otNormalMultiplier: n(e.otNormalMultiplier), otNightMultiplier: n(e.otNightMultiplier), otRestDayMultiplier: n(e.otRestDayMultiplier), otHolidayMultiplier: n(e.otHolidayMultiplier),
          otNormalHours: n(e.otNormalHours), otNightHours: n(e.otNightHours), otRestDayHours: n(e.otRestDayHours), otHolidayHours: n(e.otHolidayHours),
          paySalary: e.paySalary, payOvertime: e.payOvertime, payCommission: e.payCommission,
          debtRepayment: n(e.debtRepayment),
          deductions: n(ded.reduce((s, d) => s + n(d.amount), 0)),
          commission: n(e.commissions.reduce((s, c) => s + n(c.amount), 0)),
        };
        return {
          employee: e.employee.name,
          salary: salaryPay(row),
          overtimeHours: { normal: row.otNormalHours, night: row.otNightHours, restDay: row.otRestDayHours, holiday: row.otHolidayHours },
          overtimePay: overtimePay(row),
          commission: commissionPay(row),
          commissionJobs: e.commissions.map((c) => ({ job: c.jobName, amount: n(c.amount) })),
          grossPay: grossPay(row),
          debtRepayment: row.debtRepayment,
          deductions: ded.map((d) => ({ reason: d.reason, amount: n(d.amount) })),
          netPay: netPay(row),
          bank: e.employee.bankName,
          paid: !!e.receiptUrl,
        };
      })
      .sort((a, b) => a.employee.localeCompare(b.employee));
    const sum = (k: "salary" | "overtimePay" | "commission" | "grossPay" | "debtRepayment" | "netPay") => n(rows.reduce((s, r) => s + r[k], 0));
    const inPayroll = new Set(entries.map((e) => e.employeeId));
    return {
      month: payrollMonthLabel(pm),
      totals: { employees: rows.length, salary: sum("salary"), overtime: sum("overtimePay"), commission: sum("commission"), gross: sum("grossPay"), debtRepayments: sum("debtRepayment"), net: sum("netPay") },
      employees: rows,
      activeEmployeesWithoutPayrollThisMonth: activeEmployees.filter((e) => !inPayroll.has(e.id)).map((e) => ({ name: e.name, monthlySalary: n(e.salary) })),
      thisMonth: ecMonthLabel(thisEcMonth().y, thisEcMonth().m),
    };
  },
};
