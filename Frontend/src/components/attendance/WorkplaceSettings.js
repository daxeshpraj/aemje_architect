import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  Building2,
  CalendarDays,
  Clock,
  Edit2,
  Loader2,
  Minus,
  Plus,
  RefreshCcw,
  Save,
  Settings2,
  Tags,
  Trash2,
  AlertCircle,
  Crosshair,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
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

const GEOFENCE_CHIPS = [50, 100, 200, 500];
const ALL_DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const DEFAULT_DAY_HOURS = { MON: 8, TUE: 8, WED: 8, THU: 8, FRI: 8, SAT: 4, SUN: 0 };
const PRESET_MON_FRI = { MON: 8, TUE: 8, WED: 8, THU: 8, FRI: 8, SAT: 0, SUN: 0 };
const PRESET_MON_SAT = { MON: 8, TUE: 8, WED: 8, THU: 8, FRI: 8, SAT: 8, SUN: 0 };
const PRESET_HALF_SAT = { MON: 8, TUE: 8, WED: 8, THU: 8, FRI: 8, SAT: 4, SUN: 0 };
const SAT_OFF_OPTIONS = [
  { value: 1, label: "1st" },
  { value: 2, label: "2nd" },
  { value: 3, label: "3rd" },
  { value: 4, label: "4th" },
  { value: 5, label: "5th" },
];

function normalizeDayHours(raw) {
  const out = { ...DEFAULT_DAY_HOURS };
  if (raw && typeof raw === "object") {
    ALL_DAYS.forEach((d) => {
      if (raw[d] != null && !Number.isNaN(Number(raw[d]))) out[d] = Number(raw[d]);
    });
  }
  return out;
}

function sameDayHours(a, b) {
  return ALL_DAYS.every((d) => Number(a?.[d] || 0) === Number(b?.[d] || 0));
}

function detectPreset(dayHours) {
  if (sameDayHours(dayHours, PRESET_MON_FRI)) return "mon-fri";
  if (sameDayHours(dayHours, PRESET_MON_SAT)) return "mon-sat";
  if (sameDayHours(dayHours, PRESET_HALF_SAT)) return "half-sat";
  return "custom";
}

function formatHoursMinutes(totalMinutes) {
  const m = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(m / 60);
  const mins = m % 60;
  return `${h}h ${mins}m`;
}

function Stepper({ label, value, onChange, min = 0, max = 999, step = 1, suffix = "" }) {
  const dec = () => onChange(Math.max(min, Number(value) - step));
  const inc = () => onChange(Math.min(max, Number(value) + step));
  return (
    <div className="space-y-1.5">
      {label ? <Label className="text-sm text-gray-700 dark:text-gray-300">{label}</Label> : null}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={dec}
          className="p-2 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300"
        >
          <Minus className="w-4 h-4" />
        </button>
        <Input
          type="number"
          className="w-24 text-center"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isNaN(n)) return;
            onChange(Math.min(max, Math.max(min, n)));
          }}
        />
        {suffix ? <span className="text-sm text-gray-500">{suffix}</span> : null}
        <button
          type="button"
          onClick={inc}
          className="p-2 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

const emptyLocation = () => ({
  name: "",
  address: "",
  latitude: "",
  longitude: "",
  geofence_m: "",
  is_active: true,
});

const emptyHoliday = () => ({
  date: "",
  name: "",
  is_optional: false,
});

const emptyLeaveType = () => ({
  name: "",
  is_paid: true,
  counts_against_quota: true,
  is_active: true,
});

export default function WorkplaceSettings() {
  const [tab, setTab] = useState("general");

  // Policy
  const [policyLoading, setPolicyLoading] = useState(true);
  const [policyError, setPolicyError] = useState(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policy, setPolicy] = useState(null);
  const [dayPreset, setDayPreset] = useState("mon-fri");

  // Locations
  const [locations, setLocations] = useState([]);
  const [locLoading, setLocLoading] = useState(false);
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [editingLoc, setEditingLoc] = useState(null);
  const [locForm, setLocForm] = useState(emptyLocation());
  const [locSaving, setLocSaving] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);

  // Holidays
  const [holidayYear, setHolidayYear] = useState(new Date().getFullYear());
  const [holidays, setHolidays] = useState([]);
  const [holLoading, setHolLoading] = useState(false);
  const [holModalOpen, setHolModalOpen] = useState(false);
  const [editingHol, setEditingHol] = useState(null);
  const [holForm, setHolForm] = useState(emptyHoliday());
  const [holSaving, setHolSaving] = useState(false);

  // Leave types
  const [leaveTypes, setLeaveTypes] = useState([]);
  const [ltLoading, setLtLoading] = useState(false);
  const [ltModalOpen, setLtModalOpen] = useState(false);
  const [editingLt, setEditingLt] = useState(null);
  const [ltForm, setLtForm] = useState(emptyLeaveType());
  const [ltSaving, setLtSaving] = useState(false);

  const workHint = useMemo(() => {
    if (!policy) return "";
    const dh = normalizeDayHours(policy.day_hours);
    const grace = Number(policy.grace_min || 0);
    const weekdayH = Math.max(...ALL_DAYS.filter((d) => d !== "SAT" && d !== "SUN").map((d) => dh[d]), 0);
    const satH = Number(dh.SAT || 0);
    const wdFull = formatHoursMinutes(Math.max(0, weekdayH * 60 - grace));
    const wdOt = formatHoursMinutes(weekdayH * 60 + grace);
    const satFull = formatHoursMinutes(Math.max(0, satH * 60 - grace));
    const satOt = formatHoursMinutes(satH * 60 + grace);
    return `Weekday — Full day: ${wdFull} or more, Overtime: over ${wdOt}. Saturday — Full day: ${satFull} or more, Overtime: over ${satOt}.`;
  }, [policy]);

  const applyDayHours = (hours, preset) => {
    setPolicy((p) => (p ? { ...p, day_hours: { ...hours } } : p));
    setDayPreset(preset);
  };

  const loadPolicy = useCallback(async () => {
    setPolicyLoading(true);
    setPolicyError(null);
    try {
      const res = await axios.get(`${API}/attendance/policy`);
      const data = res.data;
      const dayHours = normalizeDayHours(data.day_hours);
      setPolicy({
        ...data,
        day_hours: dayHours,
        saturday_off_weeks: Array.isArray(data.saturday_off_weeks)
          ? data.saturday_off_weeks.map(Number)
          : [],
        working_days: (data.working_days || []).map((d) => d.toUpperCase()),
      });
      setDayPreset(detectPreset(dayHours));
    } catch (err) {
      const msg = err.response?.data?.detail || err.message || "Failed to load policy";
      setPolicyError(typeof msg === "string" ? msg : "Failed to load policy");
      setPolicy(null);
      toast.error("Failed to load workplace policy");
    } finally {
      setPolicyLoading(false);
    }
  }, []);

  const loadLocations = useCallback(async () => {
    setLocLoading(true);
    try {
      const res = await axios.get(`${API}/attendance/locations`);
      setLocations(res.data || []);
    } catch {
      toast.error("Failed to load office locations");
    } finally {
      setLocLoading(false);
    }
  }, []);

  const loadHolidays = useCallback(async (year) => {
    setHolLoading(true);
    try {
      const res = await axios.get(`${API}/attendance/holidays`, { params: { year } });
      setHolidays(res.data || []);
    } catch {
      toast.error("Failed to load holidays");
    } finally {
      setHolLoading(false);
    }
  }, []);

  const loadLeaveTypes = useCallback(async () => {
    setLtLoading(true);
    try {
      const res = await axios.get(`${API}/attendance/leave-types`);
      setLeaveTypes(res.data || []);
    } catch {
      toast.error("Failed to load leave types");
    } finally {
      setLtLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPolicy();
  }, [loadPolicy]);

  useEffect(() => {
    if (tab === "locations") loadLocations();
    if (tab === "holidays") loadHolidays(holidayYear);
    if (tab === "leave-types") loadLeaveTypes();
  }, [tab, holidayYear, loadLocations, loadHolidays, loadLeaveTypes]);

  const savePolicy = async () => {
    if (!policy || policyError) return;
    setSavingPolicy(true);
    try {
      const dayHours = normalizeDayHours(policy.day_hours);
      const payload = {
        geofence_m: Number(policy.geofence_m),
        require_selfie: !!policy.require_selfie,
        // approve_visits intentionally omitted — no field-visit UI
        checkout_approval: !!policy.checkout_approval,
        day_hours: dayHours,
        saturday_off_weeks: (policy.saturday_off_weeks || []).map(Number),
        grace_min: Number(policy.grace_min),
        annual_leave_quota: Number(policy.annual_leave_quota),
        leave_credit: policy.leave_credit || "YEARLY",
        optional_holidays: Number(policy.optional_holidays),
        auto_leave: !!policy.auto_leave,
        direct_wfh: !!policy.direct_wfh,
        allow_self_approval: !!policy.allow_self_approval,
        tracking_start_date: policy.tracking_start_date || null,
      };
      const res = await axios.put(`${API}/attendance/policy`, payload);
      const savedHours = normalizeDayHours(res.data.day_hours);
      setPolicy({
        ...res.data,
        day_hours: savedHours,
        saturday_off_weeks: Array.isArray(res.data.saturday_off_weeks)
          ? res.data.saturday_off_weeks.map(Number)
          : [],
        working_days: (res.data.working_days || []).map((d) => d.toUpperCase()),
      });
      setDayPreset(detectPreset(savedHours));
      toast.success("Policy saved");
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to save policy");
    } finally {
      setSavingPolicy(false);
    }
  };

  const setDayHour = (day, hours) => {
    if (!policy) return;
    const next = { ...normalizeDayHours(policy.day_hours), [day]: hours };
    applyDayHours(next, "custom");
  };

  const toggleSaturdayOff = (week) => {
    if (!policy) return;
    const set = new Set((policy.saturday_off_weeks || []).map(Number));
    if (set.has(week)) set.delete(week);
    else set.add(week);
    setPolicy({
      ...policy,
      saturday_off_weeks: [...set].sort((a, b) => a - b),
    });
  };

  // --- Locations ---
  const openLocModal = (row = null) => {
    setEditingLoc(row);
    setLocForm(
      row
        ? {
            name: row.name || "",
            address: row.address || "",
            latitude: row.latitude ?? "",
            longitude: row.longitude ?? "",
            geofence_m: row.geofence_m ?? "",
            is_active: row.is_active !== false,
          }
        : emptyLocation()
    );
    setLocModalOpen(true);
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      toast.error("Geolocation is not supported in this browser");
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocForm((f) => ({
          ...f,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        }));
        setGeoBusy(false);
        toast.success("Location filled from device");
      },
      (err) => {
        setGeoBusy(false);
        toast.error(err.message || "Could not get current location");
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  const saveLocation = async () => {
    if (!locForm.name.trim()) {
      toast.error("Name is required");
      return;
    }
    const lat = Number(locForm.latitude);
    const lng = Number(locForm.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      toast.error("Valid latitude and longitude are required");
      return;
    }
    setLocSaving(true);
    try {
      const payload = {
        name: locForm.name.trim(),
        address: locForm.address?.trim() || null,
        latitude: lat,
        longitude: lng,
        geofence_m:
          locForm.geofence_m === "" || locForm.geofence_m == null
            ? null
            : Number(locForm.geofence_m),
        is_active: !!locForm.is_active,
      };
      if (editingLoc) {
        await axios.put(`${API}/attendance/locations/${editingLoc.id}`, payload);
        toast.success("Location updated");
      } else {
        await axios.post(`${API}/attendance/locations`, payload);
        toast.success("Location created");
      }
      setLocModalOpen(false);
      loadLocations();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to save location");
    } finally {
      setLocSaving(false);
    }
  };

  const deleteLocation = async (id) => {
    if (!window.confirm("Delete this office location?")) return;
    try {
      await axios.delete(`${API}/attendance/locations/${id}`);
      toast.success("Location deleted");
      loadLocations();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to delete location");
    }
  };

  // --- Holidays ---
  const openHolModal = (row = null) => {
    setEditingHol(row);
    setHolForm(
      row
        ? {
            date: row.date || "",
            name: row.name || "",
            is_optional: !!row.is_optional,
          }
        : emptyHoliday()
    );
    setHolModalOpen(true);
  };

  const saveHoliday = async () => {
    if (!holForm.date || !holForm.name.trim()) {
      toast.error("Date and name are required");
      return;
    }
    setHolSaving(true);
    try {
      const payload = {
        date: holForm.date,
        name: holForm.name.trim(),
        is_optional: !!holForm.is_optional,
      };
      if (editingHol) {
        await axios.put(`${API}/attendance/holidays/${editingHol.id}`, payload);
        toast.success("Holiday updated");
      } else {
        await axios.post(`${API}/attendance/holidays`, payload);
        toast.success("Holiday added");
      }
      setHolModalOpen(false);
      loadHolidays(holidayYear);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to save holiday");
    } finally {
      setHolSaving(false);
    }
  };

  const deleteHoliday = async (id) => {
    if (!window.confirm("Delete this holiday?")) return;
    try {
      await axios.delete(`${API}/attendance/holidays/${id}`);
      toast.success("Holiday deleted");
      loadHolidays(holidayYear);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to delete holiday");
    }
  };

  // --- Leave types ---
  const openLtModal = (row = null) => {
    setEditingLt(row);
    setLtForm(
      row
        ? {
            name: row.name || "",
            is_paid: !!row.is_paid,
            counts_against_quota: !!row.counts_against_quota,
            is_active: row.is_active !== false,
          }
        : emptyLeaveType()
    );
    setLtModalOpen(true);
  };

  const saveLeaveType = async () => {
    if (!ltForm.name.trim()) {
      toast.error("Name is required");
      return;
    }
    setLtSaving(true);
    try {
      const payload = {
        name: ltForm.name.trim(),
        is_paid: !!ltForm.is_paid,
        counts_against_quota: !!ltForm.counts_against_quota,
        is_active: !!ltForm.is_active,
      };
      if (editingLt) {
        await axios.put(`${API}/attendance/leave-types/${editingLt.id}`, payload);
        toast.success("Leave type updated");
      } else {
        await axios.post(`${API}/attendance/leave-types`, payload);
        toast.success("Leave type created");
      }
      setLtModalOpen(false);
      loadLeaveTypes();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to save leave type");
    } finally {
      setLtSaving(false);
    }
  };

  const yearOptions = useMemo(() => {
    const y = new Date().getFullYear();
    return [y - 1, y, y + 1, y + 2];
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Settings2 className="w-6 h-6 text-slate-900 dark:text-slate-100" />
            Workplace Settings
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Attendance policy, offices, holidays, and leave types
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (tab === "general") loadPolicy();
            if (tab === "locations") loadLocations();
            if (tab === "holidays") loadHolidays(holidayYear);
            if (tab === "leave-types") loadLeaveTypes();
          }}
          className="p-2 text-gray-500 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
          title="Refresh"
        >
          <RefreshCcw className="w-5 h-5" />
        </button>
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
        <Tabs value={tab} onValueChange={setTab} className="w-full">
          <div className="border-b border-gray-200 dark:border-gray-800 px-2 sm:px-4 pt-2">
            <TabsList className="w-full justify-start bg-transparent h-auto p-0 gap-1 flex-wrap">
              <TabsTrigger
                value="general"
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-slate-900 data-[state=active]:bg-slate-50/50 dark:data-[state=active]:bg-slate-900/20 data-[state=active]:shadow-none px-4 py-3"
              >
                <Clock className="w-4 h-4 mr-2" />
                General
              </TabsTrigger>
              <TabsTrigger
                value="locations"
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-slate-900 data-[state=active]:bg-slate-50/50 dark:data-[state=active]:bg-slate-900/20 data-[state=active]:shadow-none px-4 py-3"
              >
                <Building2 className="w-4 h-4 mr-2" />
                Office Locations
              </TabsTrigger>
              <TabsTrigger
                value="holidays"
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-slate-900 data-[state=active]:bg-slate-50/50 dark:data-[state=active]:bg-slate-900/20 data-[state=active]:shadow-none px-4 py-3"
              >
                <CalendarDays className="w-4 h-4 mr-2" />
                Holidays
              </TabsTrigger>
              <TabsTrigger
                value="leave-types"
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-slate-900 data-[state=active]:bg-slate-50/50 dark:data-[state=active]:bg-slate-900/20 data-[state=active]:shadow-none px-4 py-3"
              >
                <Tags className="w-4 h-4 mr-2" />
                Leave Types
              </TabsTrigger>
            </TabsList>
          </div>

          {/* -------- General -------- */}
          <TabsContent value="general" className="p-6 mt-0 space-y-8">
            {policyLoading ? (
              <div className="flex justify-center py-16">
                <Loader2 className="w-8 h-8 animate-spin text-slate-700" />
              </div>
            ) : policyError ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <AlertCircle className="w-10 h-10 text-red-500" />
                <p className="text-sm text-red-600 dark:text-red-400">{policyError}</p>
                <Button variant="outline" onClick={loadPolicy}>
                  Retry
                </Button>
              </div>
            ) : policy ? (
              <>
                <section className="space-y-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Attendance policy
                  </h2>
                  <div>
                    <Label className="mb-2 block">Default geofence</Label>
                    <div className="flex flex-wrap gap-2">
                      {GEOFENCE_CHIPS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setPolicy({ ...policy, geofence_m: m })}
                          className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                            Number(policy.geofence_m) === m
                              ? "bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900"
                              : "border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-slate-400"
                          }`}
                        >
                          {m} m
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700">
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">Require selfie</p>
                        <p className="text-xs text-gray-500">Check-in / check-out photo required</p>
                      </div>
                      <Switch
                        checked={!!policy.require_selfie}
                        onCheckedChange={(v) => setPolicy({ ...policy, require_selfie: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700">
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">Checkout approval</p>
                        <p className="text-xs text-gray-500">Manager must approve check-outs</p>
                      </div>
                      <Switch
                        checked={!!policy.checkout_approval}
                        onCheckedChange={(v) => setPolicy({ ...policy, checkout_approval: v })}
                      />
                    </div>
                  </div>
                  <div className="max-w-sm">
                    <Label className="mb-1 block">Attendance tracking starts from</Label>
                    <Input
                      type="date"
                      value={policy.tracking_start_date || ""}
                      onChange={(e) =>
                        setPolicy({
                          ...policy,
                          tracking_start_date: e.target.value || null,
                        })
                      }
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      Days before this date are excluded from working / present / absent
                    </p>
                  </div>
                </section>

                <section className="space-y-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Working time
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: "mon-fri", label: "Mon–Fri", hours: PRESET_MON_FRI },
                      { id: "mon-sat", label: "Mon–Sat", hours: PRESET_MON_SAT },
                      { id: "half-sat", label: "Mon–Sat half Saturday", hours: PRESET_HALF_SAT },
                      { id: "custom", label: "Custom", hours: null },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          if (opt.hours) applyDayHours(opt.hours, opt.id);
                          else setDayPreset("custom");
                        }}
                        className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                          dayPreset === opt.id
                            ? "bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900"
                            : "border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                    {ALL_DAYS.map((day) => {
                      const hours = Number(normalizeDayHours(policy.day_hours)[day] || 0);
                      return (
                        <div key={day} className="space-y-1">
                          <Label className="text-xs text-gray-500">{day}</Label>
                          <Input
                            type="number"
                            min={0}
                            max={24}
                            step={0.5}
                            value={hours}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (Number.isNaN(n)) return;
                              setDayHour(day, Math.min(24, Math.max(0, n)));
                            }}
                            className="text-center"
                          />
                          <p className="text-[10px] text-gray-400 text-center">
                            {hours <= 0 ? "off" : `${hours}h`}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  <div className="space-y-2">
                    <Label>Saturdays off (nth of month)</Label>
                    <div className="flex flex-wrap gap-2">
                      {SAT_OFF_OPTIONS.map((opt) => {
                        const on = (policy.saturday_off_weeks || []).map(Number).includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => toggleSaturdayOff(opt.value)}
                            className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                              on
                                ? "bg-amber-600 text-white border-amber-600"
                                : "border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-gray-500">Default none — reserved for future off-Saturday rules</p>
                  </div>
                  <Stepper
                    label="Grace minutes"
                    value={Number(policy.grace_min)}
                    step={5}
                    min={0}
                    max={240}
                    suffix="min"
                    onChange={(v) => setPolicy({ ...policy, grace_min: v })}
                  />
                  <p className="text-sm text-blue-600 dark:text-blue-400 bg-blue-50/80 dark:bg-blue-950/30 rounded-lg px-3 py-2">
                    {workHint}
                  </p>
                </section>

                <section className="space-y-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Leave &amp; WFH
                  </h2>
                  <div className="grid sm:grid-cols-2 gap-6">
                    <Stepper
                      label="Annual leave quota"
                      value={Number(policy.annual_leave_quota)}
                      min={0}
                      max={365}
                      onChange={(v) => setPolicy({ ...policy, annual_leave_quota: v })}
                    />
                    <div className="space-y-1.5">
                      <Label>Leave credit</Label>
                      <Select
                        value={policy.leave_credit || "YEARLY"}
                        onValueChange={(v) => setPolicy({ ...policy, leave_credit: v })}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Credit" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="YEARLY">Yearly</SelectItem>
                          <SelectItem value="MONTHLY">Monthly</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <Stepper
                      label="Optional holidays"
                      value={Number(policy.optional_holidays)}
                      min={0}
                      max={50}
                      onChange={(v) => setPolicy({ ...policy, optional_holidays: v })}
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700">
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">Auto leave</p>
                        <p className="text-xs text-gray-500">Mark absent days as leave automatically</p>
                      </div>
                      <Switch
                        checked={!!policy.auto_leave}
                        onCheckedChange={(v) => setPolicy({ ...policy, auto_leave: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700">
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">Direct WFH</p>
                        <p className="text-xs text-gray-500">WFH requests auto-approved</p>
                      </div>
                      <Switch
                        checked={!!policy.direct_wfh}
                        onCheckedChange={(v) => setPolicy({ ...policy, direct_wfh: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 sm:col-span-2">
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">Allow self-approval</p>
                        <p className="text-xs text-gray-500">
                          Admins may approve their own leave / WFH / checkout (shown as Self-approved)
                        </p>
                      </div>
                      <Switch
                        checked={!!policy.allow_self_approval}
                        onCheckedChange={(v) => setPolicy({ ...policy, allow_self_approval: v })}
                      />
                    </div>
                  </div>
                </section>

                <div className="pt-2 flex justify-end">
                  <Button
                    onClick={savePolicy}
                    disabled={savingPolicy || !!policyError || !policy}
                    className="bg-slate-900 hover:bg-slate-950 text-white"
                  >
                    {savingPolicy ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4 mr-2" />
                    )}
                    Save
                  </Button>
                </div>
              </>
            ) : null}
          </TabsContent>

          {/* -------- Locations -------- */}
          <TabsContent value="locations" className="p-6 mt-0 space-y-4">
            <div className="flex justify-between items-center gap-3">
              <p className="text-sm text-gray-500">Office sites used for geofenced check-in</p>
              <Button onClick={() => openLocModal()} className="bg-slate-900 hover:bg-slate-950 text-white">
                <Plus className="w-4 h-4 mr-2" />
                Add location
              </Button>
            </div>
            {locLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
              </div>
            ) : (
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Address</TableHead>
                      <TableHead>Lat / Lng</TableHead>
                      <TableHead>Radius</TableHead>
                      <TableHead>Active</TableHead>
                      <TableHead className="w-[100px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {locations.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center text-gray-500 py-8">
                          No office locations yet
                        </TableCell>
                      </TableRow>
                    ) : (
                      locations.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-medium">{row.name}</TableCell>
                          <TableCell className="text-sm text-gray-500 max-w-[200px] truncate">
                            {row.address || "—"}
                          </TableCell>
                          <TableCell className="text-sm font-mono">
                            {row.latitude}, {row.longitude}
                          </TableCell>
                          <TableCell>
                            {row.geofence_m != null ? `${row.geofence_m} m` : "Policy default"}
                          </TableCell>
                          <TableCell>{row.is_active ? "Yes" : "No"}</TableCell>
                          <TableCell>
                            <div className="flex gap-1 justify-end">
                              <button
                                type="button"
                                onClick={() => openLocModal(row)}
                                className="p-2 text-gray-400 hover:text-slate-900 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteLocation(row.id)}
                                className="p-2 text-gray-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* -------- Holidays -------- */}
          <TabsContent value="holidays" className="p-6 mt-0 space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div className="flex items-center gap-3">
                <Label>Year</Label>
                <Select
                  value={String(holidayYear)}
                  onValueChange={(v) => setHolidayYear(Number(v))}
                >
                  <SelectTrigger className="w-[120px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {yearOptions.map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={() => openHolModal()} className="bg-slate-900 hover:bg-slate-950 text-white">
                <Plus className="w-4 h-4 mr-2" />
                Add holiday
              </Button>
            </div>
            {holLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
              </div>
            ) : (
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Optional</TableHead>
                      <TableHead className="w-[100px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {holidays.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-gray-500 py-8">
                          No holidays for {holidayYear}
                        </TableCell>
                      </TableRow>
                    ) : (
                      holidays.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-mono text-sm">{row.date}</TableCell>
                          <TableCell className="font-medium">{row.name}</TableCell>
                          <TableCell>{row.is_optional ? "Yes" : "No"}</TableCell>
                          <TableCell>
                            <div className="flex gap-1 justify-end">
                              <button
                                type="button"
                                onClick={() => openHolModal(row)}
                                className="p-2 text-gray-400 hover:text-slate-900 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteHoliday(row.id)}
                                className="p-2 text-gray-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* -------- Leave types -------- */}
          <TabsContent value="leave-types" className="p-6 mt-0 space-y-4">
            <div className="flex justify-between items-center gap-3">
              <p className="text-sm text-gray-500">Types available when applying leave</p>
              <Button onClick={() => openLtModal()} className="bg-slate-900 hover:bg-slate-950 text-white">
                <Plus className="w-4 h-4 mr-2" />
                Add leave type
              </Button>
            </div>
            {ltLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
              </div>
            ) : (
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Paid</TableHead>
                      <TableHead>Counts vs quota</TableHead>
                      <TableHead>Active</TableHead>
                      <TableHead className="w-[100px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {leaveTypes.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-gray-500 py-8">
                          No leave types
                        </TableCell>
                      </TableRow>
                    ) : (
                      leaveTypes.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-medium">{row.name}</TableCell>
                          <TableCell>{row.is_paid ? "Yes" : "No"}</TableCell>
                          <TableCell>{row.counts_against_quota ? "Yes" : "No"}</TableCell>
                          <TableCell>{row.is_active ? "Yes" : "No"}</TableCell>
                          <TableCell>
                            <div className="flex gap-1 justify-end">
                              <button
                                type="button"
                                onClick={() => openLtModal(row)}
                                className="p-2 text-gray-400 hover:text-slate-900 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* Location modal */}
      <Dialog open={locModalOpen} onOpenChange={setLocModalOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>{editingLoc ? "Edit location" : "Add office location"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Name</Label>
              <Input
                value={locForm.name}
                onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <Label>Address</Label>
              <Input
                value={locForm.address}
                onChange={(e) => setLocForm({ ...locForm, address: e.target.value })}
                className="mt-1"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Latitude</Label>
                <Input
                  type="number"
                  step="any"
                  value={locForm.latitude}
                  onChange={(e) => setLocForm({ ...locForm, latitude: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <Label>Longitude</Label>
                <Input
                  type="number"
                  step="any"
                  value={locForm.longitude}
                  onChange={(e) => setLocForm({ ...locForm, longitude: e.target.value })}
                  className="mt-1"
                />
              </div>
            </div>
            <Button type="button" variant="outline" onClick={useMyLocation} disabled={geoBusy} className="w-full">
              {geoBusy ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Crosshair className="w-4 h-4 mr-2" />
              )}
              Use my current location
            </Button>
            <div>
              <Label>Radius override (m, optional)</Label>
              <Input
                type="number"
                min={0}
                placeholder="Leave blank for policy default"
                value={locForm.geofence_m}
                onChange={(e) => setLocForm({ ...locForm, geofence_m: e.target.value })}
                className="mt-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="loc-active"
                checked={!!locForm.is_active}
                onCheckedChange={(v) => setLocForm({ ...locForm, is_active: !!v })}
              />
              <Label htmlFor="loc-active">Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLocModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={saveLocation}
              disabled={locSaving}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {locSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Holiday modal */}
      <Dialog open={holModalOpen} onOpenChange={setHolModalOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>{editingHol ? "Edit holiday" : "Add holiday"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Date</Label>
              <Input
                type="date"
                value={holForm.date}
                onChange={(e) => setHolForm({ ...holForm, date: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <Label>Name</Label>
              <Input
                value={holForm.name}
                onChange={(e) => setHolForm({ ...holForm, name: e.target.value })}
                className="mt-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="hol-optional"
                checked={!!holForm.is_optional}
                onCheckedChange={(v) => setHolForm({ ...holForm, is_optional: !!v })}
              />
              <Label htmlFor="hol-optional">Optional holiday</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHolModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={saveHoliday}
              disabled={holSaving}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {holSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Leave type modal */}
      <Dialog open={ltModalOpen} onOpenChange={setLtModalOpen}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle>{editingLt ? "Edit leave type" : "Add leave type"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Name</Label>
              <Input
                value={ltForm.name}
                onChange={(e) => setLtForm({ ...ltForm, name: e.target.value })}
                className="mt-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="lt-paid"
                checked={!!ltForm.is_paid}
                onCheckedChange={(v) => setLtForm({ ...ltForm, is_paid: !!v })}
              />
              <Label htmlFor="lt-paid">Paid</Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="lt-quota"
                checked={!!ltForm.counts_against_quota}
                onCheckedChange={(v) => setLtForm({ ...ltForm, counts_against_quota: !!v })}
              />
              <Label htmlFor="lt-quota">Counts against quota</Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="lt-active"
                checked={!!ltForm.is_active}
                onCheckedChange={(v) => setLtForm({ ...ltForm, is_active: !!v })}
              />
              <Label htmlFor="lt-active">Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLtModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={saveLeaveType}
              disabled={ltSaving}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {ltSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
