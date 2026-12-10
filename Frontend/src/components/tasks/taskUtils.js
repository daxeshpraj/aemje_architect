/** Shared task UI helpers (IST display, filters, permissions). */

export const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
export const API = `${BACKEND_URL}/api`;

export const PRIORITY_OPTIONS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
export const RECURRENCE_OPTIONS = [
  { value: "NONE", label: "Does not repeat" },
  { value: "DAILY", label: "Daily" },
  { value: "WEEKLY", label: "Weekly" },
  { value: "MONTHLY", label: "Monthly" },
];

export const PRIORITY_FLAG = {
  LOW: "text-slate-500 dark:text-slate-400",
  MEDIUM: "text-sky-600 dark:text-sky-400",
  HIGH: "text-amber-600 dark:text-amber-400",
  CRITICAL: "text-red-600 dark:text-red-400",
};

export function formatDetail(detail) {
  if (detail == null) return "Request failed";
  if (typeof detail === "string") return detail;
  if (typeof detail === "object" && detail.message) return detail.message;
  try {
    return JSON.stringify(detail);
  } catch {
    return "Request failed";
  }
}

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("user") || "null");
  } catch {
    return null;
  }
}

export function initials(name) {
  if (!name) return "?";
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function parseUtc(iso) {
  if (!iso) return null;
  const s = String(iso);
  const withZ = s.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`;
  const d = new Date(withZ);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function istParts(iso) {
  const d = parseUtc(iso);
  if (!d) return { date: "", time: "" };
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(d).filter((p) => p.type !== "literal").map((p) => [p.type, p.value])
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}`,
  };
}

/** Interpret date (YYYY-MM-DD) + time (HH:mm) as IST → UTC ISO string. */
export function istLocalToUtcIso(dateYmd, timeHm) {
  if (!dateYmd) return null;
  const [y, m, d] = dateYmd.split("-").map(Number);
  const [hh, mm] = (timeHm || "00:00").split(":").map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hh || 0, mm || 0) - 5.5 * 60 * 60 * 1000;
  return new Date(utcMs).toISOString();
}

export function todayIstYmd() {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date());
}

export function addDaysYmd(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function formatIstDateTime(iso) {
  const p = istParts(iso);
  if (!p.date) return "—";
  return `${p.date} ${p.time}`;
}

export function dueLabel(iso) {
  if (!iso) return null;
  const { date } = istParts(iso);
  if (!date) return null;
  const today = todayIstYmd();
  if (date === today) return "Today";
  if (date === addDaysYmd(today, 1)) return "Tomorrow";
  return date;
}

export function isOverdueTask(task) {
  if (!task || task.completed_at || task.status_is_done) return false;
  if (task.overdue) return true;
  if (!task.due_at) return false;
  const d = parseUtc(task.due_at);
  return d ? d.getTime() < Date.now() : false;
}

export function canEditTask(task, user, { isTasksAdmin = false, reportUserIds = [] } = {}) {
  if (!task || !user) return false;
  if (isTasksAdmin || user.role === "ADMIN") return true;
  if (task.assignee_id === user.id || task.created_by === user.id) return true;
  if (task.reviewer_id === user.id) return true; // status changes incl. board drag
  if (reportUserIds.includes(task.assignee_id)) return true;
  return false;
}

export function readViewMode() {
  try {
    const v = localStorage.getItem("tasks-view-mode");
    return v === "board" ? "board" : "table";
  } catch {
    return "table";
  }
}

export function writeViewMode(mode) {
  try {
    localStorage.setItem("tasks-view-mode", mode);
  } catch {
    /* ignore */
  }
}

export function readFiltersFromUrl() {
  const sp = new URLSearchParams(window.location.search);
  return {
    q: sp.get("q") || "",
    overdue: sp.get("overdue") === "true",
    due_from: sp.get("due_from") || "",
    due_to: sp.get("due_to") || "",
    status_id: sp.get("status_id") || "",
    status_not: sp.get("status_not") || "",
    assignee_id: sp.get("assignee_id") || "",
    priority: sp.get("priority") || "",
    project_id: sp.get("project_id") || "",
    page: Math.max(1, Number(sp.get("page") || 1) || 1),
  };
}

export function writeFiltersToUrl(filters) {
  const sp = new URLSearchParams();
  const set = (k, v) => {
    if (v === true) sp.set(k, "true");
    else if (v !== "" && v != null && v !== false) sp.set(k, String(v));
  };
  set("q", filters.q);
  set("overdue", filters.overdue);
  set("due_from", filters.due_from);
  set("due_to", filters.due_to);
  set("status_id", filters.status_id);
  set("status_not", filters.status_not);
  set("assignee_id", filters.assignee_id);
  set("priority", filters.priority);
  set("project_id", filters.project_id);
  if (filters.page && filters.page > 1) sp.set("page", String(filters.page));
  const qs = sp.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash || ""}`;
  window.history.replaceState(null, "", url);
}

export function checklistProgress(task) {
  if (task && (task.checklist_total != null || task.checklist_done != null)) {
    const total = Number(task.checklist_total) || 0;
    if (total <= 0) return null;
    return { done: Number(task.checklist_done) || 0, total };
  }
  const items = task?.checklist;
  if (!Array.isArray(items) || !items.length) return null;
  const done = items.filter((i) => i.is_done).length;
  return { done, total: items.length };
}
