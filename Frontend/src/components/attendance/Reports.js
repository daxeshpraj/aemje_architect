import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Download, Loader2, RefreshCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfWeek(d) {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7;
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

function formatMinutes(mins) {
  if (mins == null || Number.isNaN(Number(mins))) return "—";
  const m = Math.max(0, Number(mins));
  const h = Math.floor(m / 60);
  const rem = Math.round(m % 60);
  return `${h}h ${String(rem).padStart(2, "0")}m`;
}

const TABS = [
  { id: "summary", label: "Summary", path: "summary" },
  { id: "details", label: "Details", path: "details" },
  { id: "leaves", label: "Leaves", path: "leaves" },
  { id: "wfh", label: "WFH", path: "wfh" },
  { id: "leave-quota", label: "Leave Quota", path: "leave-quota" },
];

export default function AttendanceReports() {
  const today = useMemo(() => new Date(), []);
  const [tab, setTab] = useState("summary");
  const [preset, setPreset] = useState("this-month");
  const [fromDate, setFromDate] = useState(toISODate(startOfMonth(today)));
  const [toDate, setToDate] = useState(toISODate(today));
  const [year, setYear] = useState(today.getFullYear());
  const [punctuality, setPunctuality] = useState("ALL");
  const [staffList, setStaffList] = useState([]);
  const [staffFilter, setStaffFilter] = useState("all");
  const [staffSearch, setStaffSearch] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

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

  useEffect(() => {
    // Same visibility as Live Tracker: admin=all, manager=team.
    axios
      .get(`${API}/attendance/live`, { params: { date: toISODate(new Date()) } })
      .then((r) =>
        setStaffList(
          (r.data?.rows || []).map((x) => ({ id: x.staff_id, name: x.name }))
        )
      )
      .catch(() => setStaffList([]));
  }, []);

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staffList;
    return staffList.filter((s) => (s.name || "").toLowerCase().includes(q));
  }, [staffList, staffSearch]);

  const buildParams = useCallback(() => {
    const params = {};
    if (tab === "leave-quota") {
      params.year = year;
    } else {
      params.from = fromDate;
      params.to = toDate;
    }
    if (staffFilter && staffFilter !== "all") params.staff_id = staffFilter;
    if (tab === "details" && punctuality && punctuality !== "ALL") {
      params.punctuality = punctuality;
    }
    return params;
  }, [tab, year, fromDate, toDate, staffFilter, punctuality]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const meta = TABS.find((t) => t.id === tab);
      const res = await axios.get(`${API}/attendance/reports/${meta.path}`, {
        params: buildParams(),
      });
      setRows(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Failed to load report");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [tab, buildParams]);

  useEffect(() => {
    load();
  }, [load]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const meta = TABS.find((t) => t.id === tab);
      const res = await axios.get(`${API}/attendance/reports/${meta.path}`, {
        params: { ...buildParams(), format: "xlsx" },
        responseType: "blob",
      });
      const cd = res.headers["content-disposition"] || "";
      const match = /filename="?([^"]+)"?/i.exec(cd);
      const filename =
        match?.[1] ||
        (tab === "leave-quota"
          ? `attendance_leave_quota_${year}.xlsx`
          : `attendance_${tab}_${fromDate}_${toDate}.xlsx`);
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success("Excel downloaded");
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Export failed");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            Attendance Reports
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Summary, details, leave, WFH, and quota
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportExcel} disabled={exporting || loading}>
            {exporting ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Download className="w-4 h-4 mr-2" />
            )}
            Export to Excel
          </Button>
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

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="bg-gray-100 dark:bg-gray-800 flex flex-wrap h-auto">
          {TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="mt-4 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end gap-3 flex-wrap">
            {tab !== "leave-quota" ? (
              <>
                <div>
                  <Label className="text-xs">Preset</Label>
                  <Select value={preset} onValueChange={applyPreset}>
                    <SelectTrigger className="h-9 w-[160px] mt-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="this-week">This week</SelectItem>
                      <SelectItem value="this-month">This month</SelectItem>
                      <SelectItem value="last-month">Last month</SelectItem>
                      <SelectItem value="custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">From</Label>
                  <Input
                    type="date"
                    className="h-9 mt-1 w-[150px]"
                    value={fromDate}
                    onChange={(e) => {
                      setPreset("custom");
                      setFromDate(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label className="text-xs">To</Label>
                  <Input
                    type="date"
                    className="h-9 mt-1 w-[150px]"
                    value={toDate}
                    onChange={(e) => {
                      setPreset("custom");
                      setToDate(e.target.value);
                    }}
                  />
                </div>
              </>
            ) : (
              <div>
                <Label className="text-xs">Year</Label>
                <Input
                  type="number"
                  className="h-9 mt-1 w-[120px]"
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value) || today.getFullYear())}
                />
              </div>
            )}

            <div className="flex-1 min-w-[180px]">
              <Label className="text-xs">Staff</Label>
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
                  <SelectValue placeholder="All staff" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All staff</SelectItem>
                  {filteredStaff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {tab === "details" ? (
              <div>
                <Label className="text-xs">Punctuality</Label>
                <Select value={punctuality} onValueChange={setPunctuality}>
                  <SelectTrigger className="h-9 w-[150px] mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All</SelectItem>
                    <SelectItem value="ON_TIME">On time</SelectItem>
                    <SelectItem value="UNDERTIME">Undertime</SelectItem>
                    <SelectItem value="OVERTIME">Overtime</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          {TABS.map((t) => (
            <TabsContent key={t.id} value={t.id} className="mt-0">
              {loading ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
                  {t.id === "summary" ? (
                    <SummaryTable rows={rows} />
                  ) : t.id === "details" ? (
                    <DetailsTable rows={rows} />
                  ) : t.id === "leaves" ? (
                    <LeavesTable rows={rows} />
                  ) : t.id === "wfh" ? (
                    <WfhTable rows={rows} />
                  ) : (
                    <QuotaTable rows={rows} />
                  )}
                </div>
              )}
            </TabsContent>
          ))}
        </div>
      </Tabs>
    </div>
  );
}

function EmptyRow({ cols }) {
  return (
    <TableRow>
      <TableCell colSpan={cols} className="text-center text-gray-500 py-8">
        No rows
      </TableCell>
    </TableRow>
  );
}

function SummaryTable({ rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Staff</TableHead>
          <TableHead>Working days</TableHead>
          <TableHead>Present</TableHead>
          <TableHead>Absent</TableHead>
          <TableHead>Avg hours</TableHead>
          <TableHead>Undertime</TableHead>
          <TableHead>Overtime</TableHead>
          <TableHead>Away hours</TableHead>
          <TableHead>Leave appr.</TableHead>
          <TableHead>Leave pend.</TableHead>
          <TableHead>Unpaid</TableHead>
          <TableHead>WFH appr.</TableHead>
          <TableHead>WFH pend.</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <EmptyRow cols={13} />
        ) : (
          rows.map((r) => (
            <TableRow key={r.staff_id}>
              <TableCell className="font-medium">{r.staff_name}</TableCell>
              <TableCell>{r.working_days}</TableCell>
              <TableCell>{r.present_days}</TableCell>
              <TableCell>{r.absent_days}</TableCell>
              <TableCell>{r.avg_worked_hours}</TableCell>
              <TableCell>{r.undertime_count}</TableCell>
              <TableCell>{r.overtime_count}</TableCell>
              <TableCell>{r.total_away_hours}</TableCell>
              <TableCell>{r.leaves_approved_days}</TableCell>
              <TableCell>{r.leaves_pending_days}</TableCell>
              <TableCell>{r.unpaid_days}</TableCell>
              <TableCell>{r.wfh_approved}</TableCell>
              <TableCell>{r.wfh_pending}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

function DetailsTable({ rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Staff</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>First in</TableHead>
          <TableHead>Last out</TableHead>
          <TableHead>Worked</TableHead>
          <TableHead>Away</TableHead>
          <TableHead>Sessions</TableHead>
          <TableHead>Punctuality</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <EmptyRow cols={9} />
        ) : (
          rows.map((r) => (
            <TableRow key={`${r.staff_id}-${r.date}`}>
              <TableCell className="font-medium">{r.staff_name}</TableCell>
              <TableCell className="font-mono text-sm">{r.date}</TableCell>
              <TableCell>{r.status}</TableCell>
              <TableCell>{formatTime(r.first_check_in_at)}</TableCell>
              <TableCell>{formatTime(r.last_check_out_at)}</TableCell>
              <TableCell>{formatMinutes(r.worked_minutes)}</TableCell>
              <TableCell>{formatMinutes(r.away_minutes)}</TableCell>
              <TableCell>{r.session_count}</TableCell>
              <TableCell>{r.punctuality || "—"}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

function LeavesTable({ rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Staff</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Start</TableHead>
          <TableHead>End</TableHead>
          <TableHead>Days</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Decided by</TableHead>
          <TableHead>Comment</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <EmptyRow cols={8} />
        ) : (
          rows.map((r, i) => (
            <TableRow key={`${r.staff_id}-${r.start_date}-${i}`}>
              <TableCell className="font-medium">{r.staff_name}</TableCell>
              <TableCell>{r.leave_type || "—"}</TableCell>
              <TableCell className="font-mono text-sm">{r.start_date}</TableCell>
              <TableCell className="font-mono text-sm">{r.end_date}</TableCell>
              <TableCell>{r.days ?? "—"}</TableCell>
              <TableCell>{r.status}</TableCell>
              <TableCell>{r.decided_by_name || "—"}</TableCell>
              <TableCell className="max-w-[180px] truncate">{r.decision_comment || "—"}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

function WfhTable({ rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Staff</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Decided by</TableHead>
          <TableHead>Comment</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <EmptyRow cols={5} />
        ) : (
          rows.map((r, i) => (
            <TableRow key={`${r.staff_id}-${r.date}-${i}`}>
              <TableCell className="font-medium">{r.staff_name}</TableCell>
              <TableCell className="font-mono text-sm">{r.date}</TableCell>
              <TableCell>{r.status}</TableCell>
              <TableCell>{r.decided_by_name || "—"}</TableCell>
              <TableCell className="max-w-[180px] truncate">{r.decision_comment || "—"}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

function QuotaTable({ rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Staff</TableHead>
          <TableHead>Year</TableHead>
          <TableHead>Quota</TableHead>
          <TableHead>Used</TableHead>
          <TableHead>Pending</TableHead>
          <TableHead>Left</TableHead>
          <TableHead>Unpaid</TableHead>
          <TableHead>Earned</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <EmptyRow cols={8} />
        ) : (
          rows.map((r) => (
            <TableRow key={r.staff_id}>
              <TableCell className="font-medium">{r.staff_name}</TableCell>
              <TableCell>{r.year}</TableCell>
              <TableCell>{r.quota}</TableCell>
              <TableCell>{r.used}</TableCell>
              <TableCell>{r.pending}</TableCell>
              <TableCell>{r.left}</TableCell>
              <TableCell>{r.unpaid}</TableCell>
              <TableCell>{r.earned}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}
