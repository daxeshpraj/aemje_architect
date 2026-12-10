import React, { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { refreshNotifications } from "@/lib/notificationAlerts";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Home,
  Loader2,
  Plane,
  Plus,
  RefreshCcw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfWeek(d) {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // Mon=0
  x.setDate(x.getDate() - day);
  x.setHours(0, 0, 0, 0);
  return x;
}

function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function endOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}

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

function formatTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`).toLocaleTimeString(
      "en-IN",
      { hour: "2-digit", minute: "2-digit" }
    );
  } catch {
    return "—";
  }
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
    PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    APPROVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    DENIED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  };
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${colors[s] || "bg-gray-100 text-gray-700"}`}>
      {s || "—"}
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
    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${colors[s] || "bg-gray-100 text-gray-700"}`}>
      {label}
    </span>
  );
}

function formatMinutes(mins) {
  if (mins == null || Number.isNaN(Number(mins))) return "—";
  const m = Math.max(0, Number(mins));
  const h = Math.floor(m / 60);
  const rem = Math.round(m % 60);
  return `${h}h ${String(rem).padStart(2, "0")}m`;
}

export default function MyAttendance() {
  const today = useMemo(() => new Date(), []);
  const [preset, setPreset] = useState("this-month");
  const [fromDate, setFromDate] = useState(toISODate(startOfMonth(today)));
  const [toDate, setToDate] = useState(toISODate(today));
  const [days, setDays] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [wfh, setWfh] = useState([]);
  const [balance, setBalance] = useState(null);
  const [loading, setLoading] = useState(true);

  const [leaveTypes, setLeaveTypes] = useState([]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [wfhOpen, setWfhOpen] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    leave_type_id: "",
    start_date: toISODate(today),
    end_date: toISODate(today),
    half_day: false,
    reason: "",
  });
  const [previewDays, setPreviewDays] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [wfhDates, setWfhDates] = useState(toISODate(today));
  const [wfhReason, setWfhReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedDays, setExpandedDays] = useState(() => new Set());

  const toggleDay = (id) => {
    setExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyPreset = (id) => {
    setPreset(id);
    const now = new Date();
    if (id === "this-week") {
      setFromDate(toISODate(startOfWeek(now)));
      setToDate(toISODate(now));
    } else if (id === "this-month") {
      setFromDate(toISODate(startOfMonth(now)));
      setToDate(toISODate(now));
    } else if (id === "last-month") {
      const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      setFromDate(toISODate(startOfMonth(last)));
      setToDate(toISODate(endOfMonth(last)));
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const year = new Date(fromDate).getFullYear();
      const [myRes, leaveRes, wfhRes, balRes] = await Promise.all([
        axios.get(`${API}/attendance/my`, { params: { from: fromDate, to: toDate } }),
        axios.get(`${API}/attendance/leaves/my`),
        axios.get(`${API}/attendance/wfh/my`),
        axios.get(`${API}/attendance/balance`, { params: { year } }),
      ]);
      setDays(myRes.data || []);
      setLeaves(leaveRes.data || []);
      setWfh(wfhRes.data || []);
      setBalance(balRes.data || null);
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Failed to load attendance");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    axios
      .get(`${API}/attendance/leave-types`, { params: { active_only: true } })
      .then((r) => setLeaveTypes(r.data || []))
      .catch(() => {});
  }, []);

  // Preview leave days when modal fields change
  useEffect(() => {
    if (!leaveOpen || !leaveForm.start_date || !leaveForm.end_date) {
      setPreviewDays(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const res = await axios.get(`${API}/attendance/leaves/preview`, {
          params: {
            start: leaveForm.start_date,
            end: leaveForm.end_date,
            half_day: leaveForm.half_day,
          },
        });
        if (!cancelled) setPreviewDays(res.data.days);
      } catch (err) {
        if (!cancelled) {
          setPreviewDays(null);
          setPreviewError(formatDetail(err.response?.data?.detail));
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [leaveOpen, leaveForm.start_date, leaveForm.end_date, leaveForm.half_day]);

  const summary = useMemo(() => {
    const present = days.filter(
      (d) => d.status === "PRESENT" || d.check_in_at || d.first_check_in_at
    ).length;
    const withHours = days.filter(
      (d) => d.worked_minutes != null || d.worked_hours != null
    );
    const avg =
      withHours.length > 0
        ? withHours.reduce((s, d) => {
            if (d.worked_minutes != null) return s + Number(d.worked_minutes) / 60;
            return s + Number(d.worked_hours || 0);
          }, 0) / withHours.length
        : 0;
    const leaveCount = leaves.filter((l) => {
      if (l.status !== "APPROVED" && l.status !== "PENDING") return false;
      return l.end_date >= fromDate && l.start_date <= toDate;
    }).length;
    const wfhCount = wfh.filter((w) => {
      const d = w.date;
      return d >= fromDate && d <= toDate && (w.status === "APPROVED" || w.status === "PENDING");
    }).length;
    return { present, avg, leaveCount, wfhCount };
  }, [days, leaves, wfh, fromDate, toDate]);

  const submitLeave = async () => {
    if (!leaveForm.leave_type_id) {
      toast.error("Select a leave type");
      return;
    }
    if (previewError) {
      toast.error(previewError);
      return;
    }
    setSaving(true);
    try {
      await axios.post(`${API}/attendance/leaves`, {
        leave_type_id: leaveForm.leave_type_id,
        start_date: leaveForm.start_date,
        end_date: leaveForm.end_date,
        half_day: !!leaveForm.half_day,
        reason: leaveForm.reason || null,
      });
      toast.success("Leave applied");
      refreshNotifications();
      setLeaveOpen(false);
      load();
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail));
    } finally {
      setSaving(false);
    }
  };

  const submitWfh = async () => {
    const dates = wfhDates
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!dates.length) {
      toast.error("Enter at least one date (YYYY-MM-DD)");
      return;
    }
    setSaving(true);
    try {
      await axios.post(`${API}/attendance/wfh`, {
        dates,
        reason: wfhReason || null,
      });
      toast.success("WFH requested");
      refreshNotifications();
      setWfhOpen(false);
      load();
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail));
    } finally {
      setSaving(false);
    }
  };

  const cancelLeave = async (id) => {
    if (!window.confirm("Cancel this leave request?")) return;
    try {
      await axios.delete(`${API}/attendance/leaves/${id}`);
      toast.success("Leave cancelled");
      load();
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail));
    }
  };

  const cancelWfh = async (id) => {
    if (!window.confirm("Cancel this WFH request?")) return;
    try {
      await axios.delete(`${API}/attendance/wfh/${id}`);
      toast.success("WFH cancelled");
      load();
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <CalendarDays className="w-6 h-6" />
            My Attendance
          </h1>
          <p className="text-sm text-gray-500 mt-1">Your punches, leave, and WFH</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setLeaveOpen(true)}>
            <Plane className="w-4 h-4 mr-2" />
            Apply Leave
          </Button>
          <Button variant="outline" onClick={() => setWfhOpen(true)}>
            <Home className="w-4 h-4 mr-2" />
            Request WFH
          </Button>
          <button
            type="button"
            onClick={load}
            className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Range */}
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1">
          {[
            { id: "this-week", label: "This Week" },
            { id: "this-month", label: "This Month" },
            { id: "last-month", label: "Last Month" },
            { id: "custom", label: "Custom" },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium border ${
                preset === p.id
                  ? "bg-slate-900 text-white border-slate-900"
                  : "border-gray-200 dark:border-gray-700 text-gray-600"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <div>
            <Label className="text-xs">From</Label>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setPreset("custom");
                setFromDate(e.target.value);
              }}
              className="h-9"
            />
          </div>
          <div>
            <Label className="text-xs">To</Label>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => {
                setPreset("custom");
                setToDate(e.target.value);
              }}
              className="h-9"
            />
          </div>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: "Present days", value: summary.present, icon: Clock },
          { label: "Avg hours", value: summary.avg.toFixed(1), icon: Clock },
          { label: "Leaves", value: summary.leaveCount, icon: Plane },
          { label: "WFH", value: summary.wfhCount, icon: Home },
          {
            label: "Leave balance",
            value: balance != null ? `${balance.left ?? 0} left` : "—",
            icon: CalendarDays,
          },
        ].map((c) => (
          <div
            key={c.label}
            className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4"
          >
            <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
              <c.icon className="w-3.5 h-3.5" />
              {c.label}
            </div>
            <p className="text-xl font-bold text-gray-900 dark:text-white">{c.value}</p>
            {c.label === "Leave balance" && balance ? (
              <p className="text-[10px] text-gray-400 mt-1">
                used {balance.used} · unpaid {balance.unpaid} · pending {balance.pending}
              </p>
            ) : null}
          </div>
        ))}
      </div>

      {/* Attendance table */}
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 font-semibold text-sm">
          Attendance log
        </div>
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>First in</TableHead>
                <TableHead>Last out</TableHead>
                <TableHead>Worked</TableHead>
                <TableHead>Away</TableHead>
                <TableHead>Punctuality</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-gray-500 py-8">
                    No attendance rows in this range
                  </TableCell>
                </TableRow>
              ) : (
                days.map((row) => {
                  const open = expandedDays.has(row.id);
                  const sessions = row.sessions || [];
                  return (
                    <Fragment key={row.id}>
                      <TableRow
                        className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50"
                        onClick={() => toggleDay(row.id)}
                      >
                        <TableCell className="pr-0">
                          {sessions.length > 0 ? (
                            open ? (
                              <ChevronDown className="w-4 h-4 text-gray-400" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-gray-400" />
                            )
                          ) : (
                            <span className="inline-block w-4" />
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-sm">{row.date}</TableCell>
                        <TableCell>
                          <StatusBadge status={row.status} />
                        </TableCell>
                        <TableCell>
                          {formatTime(row.first_check_in_at || row.check_in_at)}
                        </TableCell>
                        <TableCell>
                          {formatTime(
                            row.has_open_session
                              ? null
                              : row.last_check_out_at || row.check_out_at
                          )}
                        </TableCell>
                        <TableCell>
                          {Number(row.worked_minutes) > 0
                            ? formatMinutes(row.worked_minutes)
                            : row.has_open_session
                              ? "—"
                              : formatMinutes(row.worked_minutes)}
                          {row.has_open_session ? (
                            <span className="ml-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                              + Open
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>{formatMinutes(row.away_minutes)}</TableCell>
                        <TableCell>
                          <PunctualityBadge value={row.punctuality} />
                        </TableCell>
                      </TableRow>
                      {open && sessions.length > 0
                        ? sessions.map((s, idx) => (
                            <TableRow
                              key={s.id}
                              className="bg-gray-50/80 dark:bg-gray-900/60 text-sm"
                            >
                              <TableCell />
                              <TableCell
                                colSpan={2}
                                className="text-xs text-gray-500 pl-8"
                              >
                                Session {idx + 1}
                              </TableCell>
                              <TableCell>{formatTime(s.check_in_at)}</TableCell>
                              <TableCell>{formatTime(s.check_out_at)}</TableCell>
                              <TableCell colSpan={3} className="text-xs text-gray-500">
                                {s.check_out_at
                                  ? formatMinutes(
                                      (new Date(
                                        s.check_out_at.endsWith("Z") ||
                                        s.check_out_at.includes("+")
                                          ? s.check_out_at
                                          : `${s.check_out_at}Z`
                                      ) -
                                        new Date(
                                          s.check_in_at.endsWith("Z") ||
                                          s.check_in_at.includes("+")
                                            ? s.check_in_at
                                            : `${s.check_in_at}Z`
                                        )) /
                                        60000
                                    )
                                  : "Open"}
                              </TableCell>
                            </TableRow>
                          ))
                        : null}
                    </Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
        )}
      </div>

      {/* My requests */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 font-semibold text-sm">
            Leave requests
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-80 overflow-y-auto">
            {leaves.length === 0 ? (
              <p className="p-4 text-sm text-gray-500">No leave requests</p>
            ) : (
              leaves.map((l) => (
                <div key={l.id} className="p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {l.start_date}
                      {l.end_date !== l.start_date ? ` → ${l.end_date}` : ""}
                      {l.half_day ? " (half)" : ""} · {l.days}d
                    </p>
                    <p className="text-xs text-gray-500 truncate">{l.reason || "—"}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <StatusBadge status={l.status} />
                      {l.status === "PENDING" && l.pending_with ? (
                        <span className="text-[11px] text-amber-700 dark:text-amber-400">
                          Pending with {l.pending_with === "admin" ? "admin" : l.pending_with}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {l.status === "PENDING" ? (
                    <button
                      type="button"
                      onClick={() => cancelLeave(l.id)}
                      className="p-2 text-gray-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                      title="Cancel"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 font-semibold text-sm">
            WFH requests
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-80 overflow-y-auto">
            {wfh.length === 0 ? (
              <p className="p-4 text-sm text-gray-500">No WFH requests</p>
            ) : (
              wfh.map((w) => (
                <div key={w.id} className="p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{w.date}</p>
                    <p className="text-xs text-gray-500 truncate">{w.reason || "—"}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <StatusBadge status={w.status} />
                      {w.status === "PENDING" && w.pending_with ? (
                        <span className="text-[11px] text-amber-700 dark:text-amber-400">
                          Pending with {w.pending_with === "admin" ? "admin" : w.pending_with}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {w.status === "PENDING" ? (
                    <button
                      type="button"
                      onClick={() => cancelWfh(w.id)}
                      className="p-2 text-gray-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                      title="Cancel"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Leave modal */}
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>Apply leave</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div>
              <Label>Leave type</Label>
              <Select
                value={leaveForm.leave_type_id}
                onValueChange={(v) => setLeaveForm({ ...leaveForm, leave_type_id: v })}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  {leaveTypes.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Start</Label>
                <Input
                  type="date"
                  className="mt-1"
                  value={leaveForm.start_date}
                  onChange={(e) => setLeaveForm({ ...leaveForm, start_date: e.target.value })}
                />
              </div>
              <div>
                <Label>End</Label>
                <Input
                  type="date"
                  className="mt-1"
                  value={leaveForm.end_date}
                  onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="half"
                checked={!!leaveForm.half_day}
                onCheckedChange={(v) => setLeaveForm({ ...leaveForm, half_day: !!v })}
              />
              <Label htmlFor="half">Half day</Label>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-sm">
              {previewLoading ? (
                <span className="text-gray-500 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Calculating days…
                </span>
              ) : previewError ? (
                <span className="text-red-600 dark:text-red-400">{previewError}</span>
              ) : previewDays != null ? (
                <span className="text-slate-800 dark:text-slate-200">
                  Calculated days: <strong>{previewDays}</strong>
                  <span className="text-xs text-gray-500 ml-1">(Sat = half day when scheduled)</span>
                </span>
              ) : (
                <span className="text-gray-500">Enter dates to preview days</span>
              )}
            </div>
            <div>
              <Label>Reason</Label>
              <Textarea
                className="mt-1"
                rows={2}
                value={leaveForm.reason}
                onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaveOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={submitLeave}
              disabled={saving || !!previewError || previewDays == null}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* WFH modal */}
      <Dialog open={wfhOpen} onOpenChange={setWfhOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>Request WFH</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div>
              <Label>Dates (YYYY-MM-DD, comma-separated)</Label>
              <Input
                className="mt-1"
                value={wfhDates}
                onChange={(e) => setWfhDates(e.target.value)}
                placeholder="2026-12-15, 2026-12-16"
              />
            </div>
            <div>
              <Label>Reason</Label>
              <Textarea
                className="mt-1"
                rows={2}
                value={wfhReason}
                onChange={(e) => setWfhReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWfhOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={submitWfh}
              disabled={saving}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
