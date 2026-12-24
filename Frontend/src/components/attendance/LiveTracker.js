import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  Check,
  Clock,
  Home,
  Plane,
  RefreshCcw,
  Search,
  UserX,
  Users,
  CalendarOff,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

function formatDetail(detail) {
  if (detail == null) return "Request failed";
  if (typeof detail === "string") return detail;
  if (typeof detail === "object" && detail.message) return detail.message;
  try {
    return JSON.stringify(detail);
  } catch {
    return "Request failed";
  }
}

function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function formatTime(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`);
    return d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return "—";
  }
}

function formatWorkedHours(minutes) {
  if (minutes == null || Number.isNaN(Number(minutes))) return "—";
  const m = Math.max(0, Number(minutes));
  const h = Math.floor(m / 60);
  const mins = Math.round(m % 60);
  return `${h}h ${String(mins).padStart(2, "0")}m`;
}

function parseUtc(iso) {
  if (!iso) return null;
  try {
    return new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`);
  } catch {
    return null;
  }
}

/** Closed + live open session (now − open_check_in_at). */
function rowLiveWorkedMinutes(row, now = new Date()) {
  const closed =
    row.worked_minutes_closed != null
      ? Number(row.worked_minutes_closed)
      : row.has_open_session
        ? null
        : row.worked_minutes != null
          ? Number(row.worked_minutes)
          : null;
  if (!row.has_open_session || !row.open_check_in_at) {
    return closed ?? (row.worked_minutes != null ? Number(row.worked_minutes) : null);
  }
  const openAt = parseUtc(row.open_check_in_at);
  const openMins = openAt ? Math.max(0, (now - openAt) / 60000) : 0;
  return (closed != null ? closed : 0) + openMins;
}

function formatClock(d = new Date()) {
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function StatusBadge({ status }) {
  const s = (status || "").toUpperCase();
  const colors = {
    PRESENT: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    ABSENT: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
    LEAVE: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
    WFH: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
    HOLIDAY: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    WEEKLY_OFF: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
    NOT_YET: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  };
  const label =
    s === "WEEKLY_OFF" ? "Weekly off" : s === "NOT_YET" ? "Not yet" : s || "—";
  return (
    <span
      className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
        colors[s] || "bg-gray-100 text-gray-700"
      }`}
    >
      {label}
    </span>
  );
}

function PunctualityBadge({ value }) {
  if (!value) return <span className="text-gray-400">—</span>;
  const s = String(value).toUpperCase();
  const colors = {
    ON_TIME: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    UNDERTIME: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    OVERTIME: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
    IN_PROGRESS: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  };
  const label = s === "IN_PROGRESS" ? "In progress" : s.replace("_", " ");
  return (
    <span
      className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
        colors[s] || "bg-gray-100 text-gray-700"
      }`}
    >
      {label}
    </span>
  );
}

const FILTERS = [
  { id: "ALL", label: "All", key: "total" },
  { id: "PRESENT", label: "Present", key: "present" },
  { id: "ABSENT", label: "Absent", key: "absent" },
  { id: "LEAVE", label: "On Leave", key: "on_leave" },
  { id: "WFH", label: "WFH", key: "wfh" },
  { id: "OFF", label: "Off", key: "off" },
];

export default function LiveTracker() {
  const [date, setDate] = useState(() => todayIST());
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [filter, setFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [checkedInOnly, setCheckedInOnly] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const load = useCallback(async (opts) => {
    const background = opts && opts.background === true;
    setLoading(true);
    try {
      const res = await axios.get(`${API}/attendance/live`, {
        params: { date },
        ...(background ? { headers: { "X-Background": "1" } } : {}),
      });
      setPayload(res.data);
      setLastUpdated(new Date());
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Failed to load live tracker");
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const isToday = date === todayIST();
    if (!isToday) return undefined;

    const tick = () => {
      if (document.visibilityState === "visible") load({ background: true });
    };
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, [date, load]);

  const viewingToday = date === todayIST();
  const hasAnyOpen = useMemo(
    () => (payload?.rows || []).some((r) => r.has_open_session),
    [payload]
  );

  useEffect(() => {
    if (!viewingToday || !hasAnyOpen) return undefined;
    const id = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, [viewingToday, hasAnyOpen]);

  const totals = payload?.totals || {
    total: 0,
    present: 0,
    absent: 0,
    on_leave: 0,
    wfh: 0,
    off: 0,
  };

  const tiles = [
    { label: "Total", value: totals.total, icon: Users },
    { label: "Present", value: totals.present, icon: Check },
    { label: "Absent", value: totals.absent, icon: UserX },
    { label: "On Leave", value: totals.on_leave, icon: Plane },
    { label: "WFH", value: totals.wfh, icon: Home },
    { label: "Off", value: totals.off, icon: CalendarOff },
  ];

  const rows = useMemo(() => {
    let list = payload?.rows || [];
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((r) => (r.name || "").toLowerCase().includes(q));
    }
    if (checkedInOnly) {
      list = list.filter((r) => !!r.has_open_session);
    }
    if (filter === "PRESENT") list = list.filter((r) => r.status === "PRESENT");
    else if (filter === "ABSENT") list = list.filter((r) => r.status === "ABSENT");
    else if (filter === "LEAVE") list = list.filter((r) => r.status === "LEAVE");
    else if (filter === "WFH") list = list.filter((r) => r.status === "WFH");
    else if (filter === "OFF") {
      list = list.filter((r) => r.status === "HOLIDAY" || r.status === "WEEKLY_OFF");
    }
    return list;
  }, [payload, search, checkedInOnly, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Live Tracker</h1>
          <p className="text-sm text-gray-500 mt-1">Who is in, out, on leave, or off</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-500">
            {lastUpdated ? `Last updated ${formatClock(lastUpdated)}` : "—"}
          </span>
          <button
            type="button"
            onClick={load}
            className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
            title="Refresh"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {tiles.map((t) => (
          <div
            key={t.label}
            className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4"
          >
            <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
              <t.icon className="w-3.5 h-3.5" />
              {t.label}
            </div>
            <p className="text-2xl font-bold text-gray-900 dark:text-white">{t.value}</p>
          </div>
        ))}
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end gap-3">
          <div>
            <Label className="text-xs">Date</Label>
            <Input
              type="date"
              className="h-9 mt-1 w-[160px]"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="flex-1 min-w-[180px]">
            <Label className="text-xs">Search</Label>
            <div className="relative mt-1">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <Input
                className="h-9 pl-8"
                placeholder="Search by name…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
          <label className="flex items-center gap-2 h-9 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
            <Checkbox
              checked={checkedInOnly}
              onCheckedChange={(v) => setCheckedInOnly(!!v)}
            />
            Show checked-in only
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => {
            const count = totals[f.key] ?? 0;
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  active
                    ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900"
                    : "bg-white dark:bg-gray-950 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"
                }`}
              >
                {f.label}
                <span className={`ml-1.5 ${active ? "opacity-80" : "text-gray-400"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Check-in</TableHead>
                <TableHead>Check-out</TableHead>
                <TableHead>Worked hours</TableHead>
                <TableHead>Last activity</TableHead>
                <TableHead>Punctuality</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !payload ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-gray-500 py-8">
                    Loading…
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-gray-500 py-8">
                    No staff match these filters
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => {
                  const worked = viewingToday
                    ? rowLiveWorkedMinutes(r, new Date(nowTick))
                    : r.worked_minutes;
                  return (
                  <TableRow key={r.staff_id}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} />
                    </TableCell>
                    <TableCell>{formatTime(r.check_in_at)}</TableCell>
                    <TableCell>{formatTime(r.check_out_at)}</TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1">
                        {r.has_open_session ? (
                          <Clock className="w-3.5 h-3.5 text-emerald-600" />
                        ) : null}
                        {formatWorkedHours(worked)}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm text-gray-600 dark:text-gray-300 max-w-[220px] truncate">
                      {r.last_activity || "—"}
                    </TableCell>
                    <TableCell>
                      <PunctualityBadge value={r.punctuality} />
                    </TableCell>
                  </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
