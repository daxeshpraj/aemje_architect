/** Shared task UI helpers (IST display, filters, permissions). */

import axios from "axios";
import { refreshNotifications } from "@/lib/notificationAlerts";
import { withShowHidden } from "@/lib/hiddenProjects";

export const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
export const API = `${BACKEND_URL}/api`;

export const PRIORITY_OPTIONS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

/** Plain-language priorities for staff (maps to API enums). */
export const SIMPLE_PRIORITIES = [
  { value: "LOW", label: "Low" },
  { value: "MEDIUM", label: "Normal" },
  { value: "HIGH", label: "Urgent" },
];

export function priorityLabel(priority) {
  if (priority === "LOW") return "Low";
  if (priority === "MEDIUM") return "Normal";
  if (priority === "HIGH" || priority === "CRITICAL") return "Urgent";
  return priority || "Normal";
}

export const RECURRENCE_OPTIONS = [
  { value: "NONE", label: "Does not repeat" },
  { value: "DAILY", label: "Every day" },
  { value: "WEEKLY", label: "Every week" },
  { value: "MONTHLY", label: "Every month" },
];

export const PRIORITY_FLAG = {
  LOW: "text-slate-500 dark:text-slate-400",
  MEDIUM: "text-sky-600 dark:text-sky-400",
  HIGH: "text-amber-600 dark:text-amber-400",
  CRITICAL: "text-red-600 dark:text-red-400",
};

export const PRIORITY_DOT = {
  LOW: "bg-slate-400",
  MEDIUM: "bg-sky-500",
  HIGH: "bg-amber-500",
  CRITICAL: "bg-red-500",
};

export function reviewBadgeInfo(status) {
  if (status === "SENT") {
    return {
      label: "Waiting for check",
      className:
        "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
    };
  }
  if (status === "RETURNED") {
    return {
      label: "Sent back",
      className: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100",
    };
  }
  if (status === "APPROVED") {
    return {
      label: "Checked",
      className:
        "bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100",
    };
  }
  return null;
}

/** Group open tasks by due window; Done = completed in last 7 days (collapsed by default). */
export function groupTasksForList(items) {
  const today = todayIstYmd();
  const weekEnd = addDaysYmd(today, 6);
  const doneCut = addDaysYmd(today, -7);
  const groups = {
    overdue: [],
    today: [],
    week: [],
    later: [],
    done: [],
  };
  for (const t of items || []) {
    const done = !!(t.completed_at || t.status_is_done);
    if (done) {
      const completed = istParts(t.completed_at || t.updated_at).date;
      if (completed && completed >= doneCut) groups.done.push(t);
      continue;
    }
    if (isOverdueTask(t)) {
      groups.overdue.push(t);
      continue;
    }
    const due = istParts(t.due_at).date;
    if (due === today) groups.today.push(t);
    else if (due && due > today && due <= weekEnd) groups.week.push(t);
    else groups.later.push(t);
  }
  return groups;
}

export function formatDetail(detail) {
  if (detail == null) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) =>
        typeof d === "string"
          ? d
          : d?.msg || d?.message || (typeof d === "object" ? JSON.stringify(d) : String(d))
      )
      .filter(Boolean)
      .join("; ");
  }
  if (typeof detail === "object" && detail.message) return detail.message;
  try {
    return JSON.stringify(detail);
  } catch {
    return "";
  }
}

/** Prefer API detail, then HTTP status, then axios/network message. */
export function formatAxiosError(err, fallback = "Request failed") {
  const fromDetail = formatDetail(err?.response?.data?.detail);
  if (fromDetail) return fromDetail;
  const status = err?.response?.status;
  if (status) {
    const text = err.response.statusText || "";
    return text ? `${status} ${text}` : String(status);
  }
  if (err?.message) return err.message;
  return fallback;
}

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("user") || "null");
  } catch {
    return null;
  }
}

/**
 * Module-level cache for Tasks page lookups so remounts / effect retries
 * do not hammer /people, /projects, /statuses, etc.
 */
let tasksLookupsCache = null;
let tasksLookupsInflight = null;

export function invalidateTasksLookupsCache() {
  tasksLookupsCache = null;
  tasksLookupsInflight = null;
}

export async function fetchTasksLookups() {
  if (tasksLookupsCache) return tasksLookupsCache;
  if (tasksLookupsInflight) return tasksLookupsInflight;

  tasksLookupsInflight = (async () => {
    const user = getStoredUser();
    const result = {
      isTasksAdmin: user?.role === "ADMIN",
      statuses: [],
      users: [],
      projects: [],
      templates: [],
      reportUserIds: [],
    };

    try {
      const perms = await axios.get(`${API}/permissions`);
      const role = user?.role;
      result.isTasksAdmin =
        role === "ADMIN" ||
        (perms.data || []).some(
          (p) =>
            p.role === role && p.module_id === "tasks-admin" && p.is_enabled
        );
    } catch {
      result.isTasksAdmin = user?.role === "ADMIN";
    }

    try {
      const st = await axios.get(`${API}/tasks/statuses`);
      result.statuses = st.data || [];
    } catch {
      result.statuses = [];
    }

    try {
      const u = await axios.get(`${API}/tasks/people`);
      result.users = (u.data || []).map((p) => ({
        id: p.id,
        name: p.name,
        full_name: p.name,
        linked_staff_id: p.linked_staff_id,
      }));
    } catch {
      if (user) {
        result.users = [
          {
            id: user.id,
            name: user.full_name || user.username,
            full_name: user.full_name || user.username,
          },
        ];
      }
    }

    try {
      const p = await axios.get(`${API}/tasks/projects`);
      result.projects = p.data || [];
    } catch {
      result.projects = [];
    }

    try {
      const t = await axios.get(`${API}/tasks/checklist-templates`);
      result.templates = t.data || [];
    } catch {
      result.templates = [];
    }

    try {
      const team = await axios.get(`${API}/attendance/my-team`);
      const staffIds = new Set((team.data || []).map((s) => s.id));
      result.reportUserIds = result.users
        .filter((u) => u.linked_staff_id && staffIds.has(u.linked_staff_id))
        .map((u) => u.id);
    } catch {
      result.reportUserIds = [];
    }

    tasksLookupsCache = result;
    return result;
  })();

  try {
    return await tasksLookupsInflight;
  } finally {
    tasksLookupsInflight = null;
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

export function canFullEditTask(
  task,
  user,
  { isTasksAdmin = false, reportUserIds = [] } = {}
) {
  if (!task || !user) return false;
  if (isTasksAdmin || user.role === "ADMIN") return true;
  if (task.assignee_id === user.id || task.created_by === user.id) return true;
  if (reportUserIds.includes(task.assignee_id)) return true;
  return false;
}

export function canEditTask(task, user, opts = {}) {
  if (!task || !user) return false;
  if (canFullEditTask(task, user, opts)) return true;
  if (task.reviewer_id === user.id) return true; // status / board drag
  return false;
}

export function canDeleteTask(task, user, { isTasksAdmin = false } = {}) {
  if (!task || !user) return false;
  if (isTasksAdmin || user.role === "ADMIN") return true;
  return task.created_by === user.id;
}

/** Who may send for checking (assignee/creator, never the checker). */
export function canSendForChecking(task, user) {
  if (!task || !user || !task.reviewer_id) return false;
  if (task.reviewer_id === user.id) return false;
  if (task.review_status === "SENT") return false;
  return task.assignee_id === user.id || task.created_by === user.id;
}

export function taskNeedsChecker(task) {
  return !!(task && task.reviewer_id);
}

/**
 * Mark done, or send for checking when a reviewer is set (non-admin).
 * Returns { kind: 'done'|'sent'|'reopened'|'error', data?, error? }
 */
export async function completeOrSendForChecking(
  task,
  {
    completionStatusId,
    doingStatusId,
    isTasksAdmin = false,
    reopen = false,
  } = {}
) {
  if (!task?.id) return { kind: "error", error: new Error("No task") };
  try {
    if (reopen) {
      const res = await axios.patch(`${API}/tasks/${task.id}`, {
        status_id: doingStatusId || task.status_id,
      });
      return { kind: "reopened", data: res.data };
    }
    const needsCheck = taskNeedsChecker(task) && !isTasksAdmin;
    if (needsCheck) {
      const res = await axios.post(`${API}/tasks/${task.id}/send-for-review`);
      // fetch detail-shaped row if needed
      const detail = await axios.get(`${API}/tasks/${task.id}`);
      refreshNotifications();
      return { kind: "sent", data: detail.data, send: res.data };
    }
    if (!completionStatusId) {
      return { kind: "error", error: new Error("Done status missing") };
    }
    const res = await axios.patch(`${API}/tasks/${task.id}`, {
      status_id: completionStatusId,
    });
    const data = res.data;
    if (data?.review_status === "SENT" && !data?.completed_at) {
      return { kind: "sent", data };
    }
    return { kind: "done", data };
  } catch (error) {
    return { kind: "error", error };
  }
}

export function readTaskCodeFromUrl() {
  try {
    return new URLSearchParams(window.location.search).get("task") || "";
  } catch {
    return "";
  }
}

export function setTaskCodeInUrl(code) {
  try {
    const sp = new URLSearchParams(window.location.search);
    if (code) sp.set("task", String(code));
    else sp.delete("task");
    const qs = sp.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash || ""}`
    );
  } catch {
    /* ignore */
  }
}

export function uploadFileUrl(pathOrUrl) {
  if (!pathOrUrl) return "";
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const p = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  let url;
  if (p.startsWith("/api/")) url = `${BACKEND_URL}${p}`;
  else if (p.startsWith("/uploads/")) url = `${BACKEND_URL}/api${p}`;
  else url = `${BACKEND_URL}/api/uploads/${p.replace(/^\//, "")}`;
  return withShowHidden(url);
}

export function formatActivityLine(act, { statusNames = {} } = {}) {
  const who = act.actor_name || "Someone";
  const type = act.type;
  if (type === "COMMENT") return null; // rendered separately
  if (type === "CREATED") return `${who} added this task`;
  if (type === "ASSIGNED") {
    return `${who} changed who it is assigned to`;
  }
  if (type === "STATUS_CHANGED") {
    const from = statusNames[act.from_value] || act.from_value || "?";
    const to = statusNames[act.to_value] || act.to_value || "?";
    return `${who} moved it from ${from} to ${to}`;
  }
  if (type === "FIELD_CHANGED") {
    return `${who} changed ${act.field || "a field"}`;
  }
  if (type === "REVIEW_SENT") return `${who} sent it for checking`;
  if (type === "REVIEW_DECIDED") {
    const decision = act.to_value || "";
    const extra = act.comment_text ? `: ${act.comment_text}` : "";
    if (decision === "RETURNED") return `${who} sent it back${extra}`;
    return `${who} checked it off${extra}`;
  }
  if (type === "CHECKLIST") return `${who} updated the checklist`;
  if (type === "ATTACHMENT")
    return `${who} ${act.field === "delete" ? "removed" : "added"} a file`;
  return `${who}: ${type}`;
}

export function readViewMode() {
  try {
    const v = localStorage.getItem("tasks-view-mode");
    if (v === "board") return "board";
    return "list"; // grouped list is the default
  } catch {
    return "list";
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
  // Preserve deep-link task code and tab across filter updates.
  try {
    const existing = new URLSearchParams(window.location.search);
    const task = existing.get("task");
    if (task) sp.set("task", task);
    const tab = existing.get("tab");
    if (tab) sp.set("tab", tab);
  } catch {
    /* ignore */
  }
  const qs = sp.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash || ""}`;
  window.history.replaceState(null, "", url);
}

/** Always returns { done, total } — never null (safe for list/board/detail). */
export function checklistProgress(task) {
  if (!task) return { done: 0, total: 0 };
  if (task.checklist_total != null || task.checklist_done != null) {
    return {
      done: Number(task.checklist_done) || 0,
      total: Number(task.checklist_total) || 0,
    };
  }
  const items = Array.isArray(task.checklist) ? task.checklist : null;
  if (items && items.length) {
    const done = items.filter((i) => i && i.is_done).length;
    return { done, total: items.length };
  }
  return { done: 0, total: 0 };
}

/** Normalize create/detail payload into a list-row shape for optimistic UI. */
export function asListTask(task, fallbacks = {}) {
  if (!task || typeof task !== "object") return task;
  return {
    ...fallbacks,
    ...task,
    checklist_total: task.checklist_total ?? (Array.isArray(task.checklist) ? task.checklist.length : 0),
    checklist_done:
      task.checklist_done ??
      (Array.isArray(task.checklist)
        ? task.checklist.filter((i) => i && i.is_done).length
        : 0),
    overdue: !!task.overdue,
    status_is_done: task.status_is_done ?? false,
    review_status: task.review_status ?? "NONE",
  };
}
