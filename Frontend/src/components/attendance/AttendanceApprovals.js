import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { refreshNotifications } from "@/lib/notificationAlerts";
import {
  Check,
  Home,
  Loader2,
  Plane,
  Plus,
  RefreshCcw,
  Search,
  Users,
  X,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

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

function toISODate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatWhen(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`);
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatTime(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`);
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

function readCurrentUser() {
  try {
    return JSON.parse(localStorage.getItem("user") || "null");
  } catch {
    return null;
  }
}

function rowStatus(row) {
  return (row.status || row.checkout_approval_status || "").toUpperCase();
}

function StatusBadge({ row }) {
  const st = rowStatus(row);
  const self = st === "APPROVED" && (row.is_self_approved || row.decided_by_label === "Self-approved");
  const label = self ? "Self-approved" : st || "—";
  const colors = {
    PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    APPROVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    DENIED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
    "Self-approved": "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  };
  return (
    <div className="space-y-0.5">
      <span
        className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
          colors[label] || colors[st] || "bg-gray-100 text-gray-700"
        }`}
        title={row.decision_comment || undefined}
      >
        {label}
      </span>
      {row.decision_comment ? (
        <p className="text-[11px] text-gray-500 dark:text-gray-400 max-w-[160px] truncate" title={row.decision_comment}>
          {row.decision_comment}
        </p>
      ) : null}
    </div>
  );
}

function DecisionCells({ row }) {
  const by =
    row.decided_by_label === "Self-approved"
      ? "Self-approved"
      : row.decided_by_name || row.decided_by_label || "—";
  return (
    <>
      <TableCell className="text-sm whitespace-nowrap">{by}</TableCell>
      <TableCell className="text-sm whitespace-nowrap">{formatWhen(row.decided_at)}</TableCell>
    </>
  );
}

export default function AttendanceApprovals({ teamOnly = false }) {
  const currentUser = useMemo(() => readCurrentUser(), []);
  const myStaffId = currentUser?.linked_staff_id || null;
  const isAdminApprover = !teamOnly;

  const [summary, setSummary] = useState(null);
  const [policy, setPolicy] = useState(null);
  const [tab, setTab] = useState("leave");
  const [status, setStatus] = useState("PENDING");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new Set());

  const [staffList, setStaffList] = useState([]);
  const [staffFilter, setStaffFilter] = useState("all");
  const [staffSearch, setStaffSearch] = useState("");

  const [leaveTypes, setLeaveTypes] = useState([]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    staff_id: "",
    leave_type_id: "",
    start_date: toISODate(),
    end_date: toISODate(),
    half_day: false,
    reason: "",
  });
  const [previewDays, setPreviewDays] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [denyOpen, setDenyOpen] = useState(false);
  const [denyIds, setDenyIds] = useState([]);
  const [denyComment, setDenyComment] = useState("");

  const allowSelfApproval = !!policy?.allow_self_approval;

  const isOwn = useCallback(
    (row) => !!(myStaffId && row.staff_id === myStaffId),
    [myStaffId]
  );

  const canDecide = useCallback(
    (row) => (isAdminApprover && allowSelfApproval) || !isOwn(row),
    [isAdminApprover, allowSelfApproval, isOwn]
  );

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    const active = staffList.filter((s) => s.is_active !== false);
    if (!q) return active;
    return active.filter((s) => (s.name || "").toLowerCase().includes(q));
  }, [staffList, staffSearch]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await axios.get(`${API}/attendance/today-summary`);
      setSummary(res.data);
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Failed to load summary");
    }
  }, []);

  const loadPolicy = useCallback(async () => {
    try {
      const res = await axios.get(`${API}/attendance/policy`);
      setPolicy(res.data);
    } catch {
      setPolicy(null);
    }
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    setSelected(new Set());
    try {
      const params = { type: tab, status };
      if (staffFilter && staffFilter !== "all") params.staff_id = staffFilter;
      const res = await axios.get(`${API}/attendance/approvals`, { params });
      setRows(res.data || []);
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Failed to load approvals");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [tab, status, staffFilter]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadSummary(), loadRows()]);
  }, [loadSummary, loadRows]);

  useEffect(() => {
    loadPolicy();
    const staffUrl = teamOnly ? `${API}/attendance/my-team` : `${API}/staff`;
    axios
      .get(staffUrl)
      .then((r) => setStaffList(r.data || []))
      .catch(() => {});
    axios
      .get(`${API}/attendance/leave-types`, { params: { active_only: true } })
      .then((r) => setLeaveTypes(r.data || []))
      .catch(() => {});
  }, [loadPolicy, teamOnly]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  useEffect(() => {
    if (!leaveOpen || !leaveForm.start_date || !leaveForm.end_date) {
      setPreviewDays(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await axios.get(`${API}/attendance/leaves/preview`, {
          params: {
            start: leaveForm.start_date,
            end: leaveForm.end_date,
            half_day: leaveForm.half_day,
          },
        });
        if (!cancelled) {
          setPreviewDays(res.data.days);
          setPreviewError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewDays(null);
          setPreviewError(formatDetail(err.response?.data?.detail));
        }
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [leaveOpen, leaveForm.start_date, leaveForm.end_date, leaveForm.half_day]);

  const showDecisionCols = status !== "PENDING";

  const actionableIds = useMemo(
    () =>
      rows
        .filter((r) => rowStatus(r) === "PENDING" && canDecide(r))
        .map((r) => r.id),
    [rows, canDecide]
  );

  const toggleOne = (id, checked) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleAll = (checked) => {
    setSelected(checked ? new Set(actionableIds) : new Set());
  };

  const decideOne = async (id, action, comment = null) => {
    setBusy(true);
    try {
      await axios.post(`${API}/attendance/approvals/${tab}/${id}/${action}`, {
        comment: comment || null,
      });
      toast.success(action === "approve" ? "Approved" : "Denied");
      refreshNotifications();
      await refreshAll();
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const decideBulk = async (action, comment = null) => {
    const ids = [...selected].filter((id) => actionableIds.includes(id));
    if (!ids.length) {
      toast.error("Select at least one request you can decide");
      return;
    }
    setBusy(true);
    let ok = 0;
    let fail = 0;
    for (const id of ids) {
      try {
        await axios.post(`${API}/attendance/approvals/${tab}/${id}/${action}`, {
          comment: comment || null,
        });
        ok += 1;
      } catch {
        fail += 1;
      }
    }
    setBusy(false);
    if (ok) {
      toast.success(`${ok} ${action === "approve" ? "approved" : "denied"}`);
      refreshNotifications();
    }
    if (fail) toast.error(`${fail} failed`);
    await refreshAll();
  };

  const openDeny = (ids) => {
    setDenyIds(ids);
    setDenyComment("");
    setDenyOpen(true);
  };

  const submitDeny = async () => {
    setDenyOpen(false);
    if (denyIds.length === 1) {
      await decideOne(denyIds[0], "deny", denyComment);
    } else {
      setSelected(new Set(denyIds));
      await decideBulk("deny", denyComment);
    }
  };

  const submitOnBehalf = async () => {
    if (!leaveForm.staff_id || !leaveForm.leave_type_id) {
      toast.error("Select employee and leave type");
      return;
    }
    if (previewError) {
      toast.error(previewError);
      return;
    }
    setBusy(true);
    try {
      await axios.post(`${API}/attendance/leaves/on-behalf`, {
        staff_id: leaveForm.staff_id,
        leave_type_id: leaveForm.leave_type_id,
        start_date: leaveForm.start_date,
        end_date: leaveForm.end_date,
        half_day: !!leaveForm.half_day,
        reason: leaveForm.reason || null,
      });
      toast.success("Leave applied for employee");
      refreshNotifications();
      setLeaveOpen(false);
      await refreshAll();
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail));
    } finally {
      setBusy(false);
    }
  };

  const tiles = [
    {
      label: teamOnly ? "Team size" : "Total Employees",
      value: summary?.total_employees ?? "—",
      icon: Users,
    },
    { label: "Checked In", value: summary?.checked_in ?? "—", icon: Check },
    { label: "On Leave", value: summary?.on_leave ?? "—", icon: Plane },
    { label: "WFH", value: summary?.wfh ?? "—", icon: Home },
  ];

  const allSelected =
    actionableIds.length > 0 && actionableIds.every((id) => selected.has(id));

  const renderActions = (row) => {
    if (rowStatus(row) !== "PENDING") {
      return <span className="text-xs text-gray-400">—</span>;
    }
    if (!canDecide(row)) {
      return (
        <span className="text-xs text-amber-600 dark:text-amber-400">
          Waiting for another approver
        </span>
      );
    }
    return (
      <div className="flex gap-1">
        <Button
          size="sm"
          className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
          disabled={busy}
          onClick={() => decideOne(row.id, "approve")}
        >
          Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-8"
          disabled={busy}
          onClick={() => openDeny([row.id])}
        >
          Deny
        </Button>
      </div>
    );
  };

  const renderSelectCell = (row) =>
    rowStatus(row) === "PENDING" && canDecide(row) ? (
      <Checkbox
        checked={selected.has(row.id)}
        onCheckedChange={(v) => toggleOne(row.id, !!v)}
      />
    ) : null;

  const selectHeader =
    actionableIds.length > 0 ? (
      <Checkbox
        checked={allSelected}
        onCheckedChange={(v) => toggleAll(!!v)}
        disabled={!actionableIds.length}
      />
    ) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {teamOnly ? "Team Approvals" : "Approvals"}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {teamOnly
              ? "Leave, WFH, and checkout for your direct reports"
              : "Leave, WFH, and checkout decisions"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdminApprover ? (
            <Button variant="outline" onClick={() => setLeaveOpen(true)}>
              <Plus className="w-4 h-4 mr-2" />
              Apply Leave for Employee
            </Button>
          ) : null}
          <button
            type="button"
            onClick={refreshAll}
            className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
            title="Refresh"
          >
            <RefreshCcw className={`w-5 h-5 ${loading || busy ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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

      <Tabs value={tab} onValueChange={(v) => { setTab(v); setStatus("PENDING"); }}>
        <TabsList className="bg-gray-100 dark:bg-gray-800">
          <TabsTrigger value="leave">Leave Requests</TabsTrigger>
          <TabsTrigger value="wfh">WFH Requests</TabsTrigger>
          <TabsTrigger value="checkout">Checkout Approvals</TabsTrigger>
        </TabsList>

        <div className="mt-4 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
          <div className="p-4 flex flex-col lg:flex-row lg:items-end gap-3 border-b border-gray-200 dark:border-gray-800">
            <div className="flex-1 min-w-[200px]">
              <Label className="text-xs">Employee</Label>
              <div className="relative mt-1">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <Input
                  className="h-9 pl-8 mb-2"
                  placeholder="Search staff…"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                />
              </div>
              <Select value={staffFilter} onValueChange={setStaffFilter}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All employees" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All employees</SelectItem>
                  {filteredStaff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-9 w-[140px] mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="APPROVED">Approved</SelectItem>
                  <SelectItem value="DENIED">Denied</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {actionableIds.length > 0 ? (
              <div className="flex flex-wrap gap-2 lg:ml-auto">
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  disabled={busy || selected.size === 0}
                  onClick={() => decideBulk("approve")}
                >
                  Approve selected
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || selected.size === 0}
                  onClick={() => openDeny([...selected])}
                >
                  Deny selected
                </Button>
              </div>
            ) : null}
          </div>

          <TabsContent value="leave" className="m-0">
            {loading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">{selectHeader}</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Applied On</TableHead>
                    <TableHead>Start</TableHead>
                    <TableHead>End</TableHead>
                    <TableHead>Days</TableHead>
                    <TableHead>Leave Type</TableHead>
                    <TableHead>Reason</TableHead>
                    {showDecisionCols ? (
                      <>
                        <TableHead>Status</TableHead>
                        <TableHead>Decided by</TableHead>
                        <TableHead>Decided on</TableHead>
                      </>
                    ) : null}
                    <TableHead>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={showDecisionCols ? 12 : 9}
                        className="text-center text-gray-500 py-8"
                      >
                        No leave requests
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{renderSelectCell(row)}</TableCell>
                        <TableCell className="font-medium">{row.staff_name || "—"}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">
                          {formatWhen(row.created_at)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">{row.start_date}</TableCell>
                        <TableCell className="font-mono text-sm">{row.end_date}</TableCell>
                        <TableCell>
                          {row.days != null ? row.days : "—"}
                          {row.half_day ? " (½)" : ""}
                        </TableCell>
                        <TableCell>{row.leave_type_name || "—"}</TableCell>
                        <TableCell className="max-w-[180px] truncate text-sm text-gray-600">
                          {row.reason || "—"}
                        </TableCell>
                        {showDecisionCols ? (
                          <>
                            <TableCell>
                              <StatusBadge row={row} />
                            </TableCell>
                            <DecisionCells row={row} />
                          </>
                        ) : null}
                        <TableCell>{renderActions(row)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}
          </TabsContent>

          <TabsContent value="wfh" className="m-0">
            {loading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">{selectHeader}</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Applied On</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Reason</TableHead>
                    {showDecisionCols ? (
                      <>
                        <TableHead>Status</TableHead>
                        <TableHead>Decided by</TableHead>
                        <TableHead>Decided on</TableHead>
                      </>
                    ) : null}
                    <TableHead>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={showDecisionCols ? 9 : 6}
                        className="text-center text-gray-500 py-8"
                      >
                        No WFH requests
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{renderSelectCell(row)}</TableCell>
                        <TableCell className="font-medium">{row.staff_name || "—"}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">
                          {formatWhen(row.created_at)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">{row.date}</TableCell>
                        <TableCell className="max-w-[220px] truncate text-sm text-gray-600">
                          {row.reason || "—"}
                        </TableCell>
                        {showDecisionCols ? (
                          <>
                            <TableCell>
                              <StatusBadge row={row} />
                            </TableCell>
                            <DecisionCells row={row} />
                          </>
                        ) : null}
                        <TableCell>{renderActions(row)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}
          </TabsContent>

          <TabsContent value="checkout" className="m-0">
            {loading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">{selectHeader}</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Check-in</TableHead>
                    <TableHead>Check-out</TableHead>
                    <TableHead>Hours</TableHead>
                    {showDecisionCols ? (
                      <>
                        <TableHead>Status</TableHead>
                        <TableHead>Decided by</TableHead>
                        <TableHead>Decided on</TableHead>
                      </>
                    ) : null}
                    <TableHead>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={showDecisionCols ? 10 : 7}
                        className="text-center text-gray-500 py-8"
                      >
                        No checkout approvals
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{renderSelectCell(row)}</TableCell>
                        <TableCell className="font-medium">{row.staff_name || "—"}</TableCell>
                        <TableCell className="font-mono text-sm">{row.date}</TableCell>
                        <TableCell>{formatTime(row.check_in_at)}</TableCell>
                        <TableCell>{formatTime(row.check_out_at)}</TableCell>
                        <TableCell>
                          {row.worked_hours != null ? Number(row.worked_hours).toFixed(2) : "—"}
                        </TableCell>
                        {showDecisionCols ? (
                          <>
                            <TableCell>
                              <StatusBadge row={row} />
                            </TableCell>
                            <DecisionCells row={row} />
                          </>
                        ) : null}
                        <TableCell>{renderActions(row)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}
          </TabsContent>
        </div>
      </Tabs>

      {/* Deny comment */}
      <Dialog open={denyOpen} onOpenChange={setDenyOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>Deny request{denyIds.length > 1 ? "s" : ""}</DialogTitle>
          </DialogHeader>
          <div>
            <Label>Comment (optional)</Label>
            <Textarea
              className="mt-1"
              rows={3}
              value={denyComment}
              onChange={(e) => setDenyComment(e.target.value)}
              placeholder="Reason for denial"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDenyOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={submitDeny}
              disabled={busy}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4 mr-1" />}
              Deny
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Apply leave on behalf */}
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>Apply leave for employee</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div>
              <Label>Employee</Label>
              <Select
                value={leaveForm.staff_id}
                onValueChange={(v) => setLeaveForm({ ...leaveForm, staff_id: v })}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Select staff" />
                </SelectTrigger>
                <SelectContent>
                  {staffList
                    .filter((s) => s.is_active !== false)
                    .map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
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
                id="half-ob"
                checked={!!leaveForm.half_day}
                onCheckedChange={(v) => setLeaveForm({ ...leaveForm, half_day: !!v })}
              />
              <Label htmlFor="half-ob">Half day</Label>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-sm">
              {previewError ? (
                <span className="text-red-600">{previewError}</span>
              ) : previewDays != null ? (
                <span>
                  Calculated days: <strong>{previewDays}</strong>
                </span>
              ) : (
                <span className="text-gray-500">Enter dates to preview</span>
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
              onClick={submitOnBehalf}
              disabled={busy || !!previewError || previewDays == null}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
