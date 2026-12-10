import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { Label } from "@/components/ui/label";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

function formatDetail(detail, officeName) {
  if (detail == null) return "Request failed";
  if (typeof detail === "string") return detail;
  if (typeof detail === "object") {
    if (detail.distance_m != null) {
      const meters = Math.round(detail.distance_m);
      const place = officeName || "office";
      const allowed =
        detail.allowed_m != null ? ` (allowed ${detail.allowed_m} m)` : "";
      return `You are ${meters} m from ${place}${allowed}`;
    }
    if (detail.message) return detail.message;
    try {
      return JSON.stringify(detail);
    } catch {
      return "Request failed";
    }
  }
  return String(detail);
}

function formatTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`).toLocaleTimeString(
      "en-IN",
      { hour: "2-digit", minute: "2-digit" }
    );
  } catch {
    return iso;
  }
}

function parseUtc(iso) {
  if (!iso) return null;
  try {
    return new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`);
  } catch {
    return null;
  }
}

/** Closed sessions + (now − open check-in) when still checked in. */
function liveWorkedMinutes(sessions, now = new Date()) {
  if (!sessions?.length) return null;
  let total = 0;
  let hasAny = false;
  for (const s of sessions) {
    const cin = parseUtc(s.check_in_at);
    if (!cin) continue;
    hasAny = true;
    const cout = parseUtc(s.check_out_at);
    if (cout && cout >= cin) {
      total += (cout - cin) / 60000;
    } else if (!s.check_out_at) {
      total += Math.max(0, (now - cin) / 60000);
    }
  }
  return hasAny ? total : null;
}

function formatWorkedHoursLabel(minutes) {
  if (minutes == null || Number.isNaN(minutes)) return null;
  return `${(Math.max(0, minutes) / 60).toFixed(2)} h worked`;
}

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation is not supported in this browser"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0,
    });
  });
}

export default function AttendanceWidget() {
  const [today, setToday] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [policy, setPolicy] = useState(null);
  const [locations, setLocations] = useState([]);
  const [locationId, setLocationId] = useState("");

  const [selfieOpen, setSelfieOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState(null); // 'in' | 'out'
  const [pendingCoords, setPendingCoords] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [todayRes, policyRes, locRes] = await Promise.all([
        axios.get(`${API}/attendance/today`),
        axios.get(`${API}/attendance/policy`),
        axios.get(`${API}/attendance/locations`, { params: { active_only: true } }),
      ]);
      setToday(todayRes.data || null);
      setPolicy(policyRes.data);
      const locs = locRes.data || [];
      setLocations(locs);
      setLocationId((prev) => prev || (locs[0]?.id ?? ""));
    } catch (err) {
      // Silent if no linked staff / no module — widget still shows a quiet error
      const detail = err.response?.data?.detail;
      if (err.response?.status !== 403) {
        console.warn("AttendanceWidget load:", detail || err.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    return () => stopCamera();
  }, [load]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  const startCamera = async () => {
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
    } catch (err) {
      toast.error(err.message || "Could not open camera");
      setSelfieOpen(false);
    }
  };

  useEffect(() => {
    if (selfieOpen) startCamera();
    else stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfieOpen]);

  const captureAndUpload = async () => {
    const video = videoRef.current;
    if (!video) throw new Error("Camera not ready");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Failed to capture photo"))),
        "image/jpeg",
        0.9
      );
    });
    const form = new FormData();
    form.append("file", blob, `selfie-${Date.now()}.jpg`);
    const res = await axios.post(`${API}/upload?folder=selfies`, form);
    return res.data.url;
  };

  const submitPunch = async (action, coords, selfieUrl) => {
    setBusy(true);
    try {
      if (action === "in") {
        if (!locationId) {
          toast.error("Select an office location");
          return;
        }
        const body = {
          office_location_id: locationId,
          latitude: coords.latitude,
          longitude: coords.longitude,
        };
        if (selfieUrl) body.selfie_url = selfieUrl;
        const res = await axios.post(`${API}/attendance/check-in`, body);
        setToday(res.data);
        toast.success("Checked in");
      } else {
        const body = {
          latitude: coords.latitude,
          longitude: coords.longitude,
        };
        if (selfieUrl) body.selfie_url = selfieUrl;
        const res = await axios.post(`${API}/attendance/check-out`, body);
        setToday(res.data);
        toast.success("Checked out");
      }
      setSelfieOpen(false);
      setPendingAction(null);
      setPendingCoords(null);
    } catch (err) {
      const officeId =
        action === "in" ? locationId : today?.office_location_id || locationId;
      const office =
        locations.find((l) => l.id === officeId)?.name || undefined;
      toast.error(formatDetail(err.response?.data?.detail, office) || "Punch failed");
    } finally {
      setBusy(false);
    }
  };

  const handlePunch = async (action) => {
    setBusy(true);
    try {
      const pos = await getPosition();
      const coords = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      };
      if (policy?.require_selfie) {
        setPendingAction(action);
        setPendingCoords(coords);
        setSelfieOpen(true);
        setBusy(false);
        return;
      }
      await submitPunch(action, coords, null);
    } catch (err) {
      const denied = err?.code === 1 || /denied/i.test(err?.message || "");
      toast.error(
        denied
          ? "Location permission denied. Enable GPS to check in/out."
          : err.message || "Could not get GPS location"
      );
      setBusy(false);
    }
  };

  const confirmSelfie = async () => {
    if (!pendingAction || !pendingCoords) return;
    setBusy(true);
    try {
      const url = await captureAndUpload();
      stopCamera();
      await submitPunch(pendingAction, pendingCoords, url);
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || err.message || "Selfie failed");
      setBusy(false);
    }
  };

  const locationName = (id) => locations.find((l) => l.id === id)?.name || id || "—";
  const openSession = today?.has_open_session;
  const sessions = today?.sessions || [];
  const currentSession = openSession
    ? [...sessions].reverse().find((s) => !s.check_out_at)
    : null;
  const lastClosed = !openSession
    ? [...sessions].reverse().find((s) => s.check_out_at)
    : null;
  const sessionCount = today?.session_count ?? sessions.length;

  useEffect(() => {
    if (!openSession) return undefined;
    const id = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, [openSession]);

  const workedLabel = formatWorkedHoursLabel(
    liveWorkedMinutes(sessions, new Date(nowTick)) ??
      (today?.worked_minutes != null ? Number(today.worked_minutes) : null)
  );

  if (loading) {
    return (
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 flex items-center gap-2 text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading attendance…
      </div>
    );
  }

  return (
    <>
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
              <Clock className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              Today&apos;s attendance
            </div>
            {!today || (!today.first_check_in_at && !today.check_in_at) ? (
              <p className="text-sm text-amber-600 dark:text-amber-400">Not checked in</p>
            ) : (
              <div className="text-sm text-gray-600 dark:text-gray-300 space-y-0.5">
                {openSession ? (
                  <p className="flex items-center gap-1.5 flex-wrap">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    Checked in since {formatTime(currentSession?.check_in_at || today.check_in_at)}
                    {today.office_location_id ? (
                      <span className="inline-flex items-center gap-1 text-gray-500">
                        <MapPin className="w-3 h-3" />
                        {locationName(today.office_location_id)}
                      </span>
                    ) : null}
                  </p>
                ) : (
                  <p className="flex items-center gap-1.5 flex-wrap">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
                    Checked out at {formatTime(lastClosed?.check_out_at || today.last_check_out_at || today.check_out_at)}
                    <span className="text-emerald-600 dark:text-emerald-400">— Check in again</span>
                  </p>
                )}
                <p className="text-xs text-gray-500">
                  {[workedLabel, sessionCount ? `${sessionCount} session${sessionCount === 1 ? "" : "s"}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                  {today.punctuality === "IN_PROGRESS" ? " · In progress" : ""}
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {!openSession && locations.length > 1 ? (
              <div className="min-w-[180px]">
                <Select value={locationId} onValueChange={setLocationId}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Office" />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {!openSession ? (
              <Button
                onClick={() => handlePunch("in")}
                disabled={busy || !locationId}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <LogIn className="w-4 h-4 mr-2" />}
                {today?.session_count ? "Check In Again" : "Check In"}
              </Button>
            ) : (
              <Button
                onClick={() => handlePunch("out")}
                disabled={busy}
                className="bg-slate-900 hover:bg-slate-950 text-white"
              >
                {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <LogOut className="w-4 h-4 mr-2" />}
                Check Out
              </Button>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={selfieOpen}
        onOpenChange={(open) => {
          if (!open) {
            setSelfieOpen(false);
            stopCamera();
            setPendingAction(null);
            setPendingCoords(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md bg-white dark:bg-gray-900">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Camera className="w-5 h-5" />
              Selfie required
            </DialogTitle>
          </DialogHeader>
          <div className="relative rounded-lg overflow-hidden bg-black aspect-[4/3]">
            <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            {!cameraReady ? (
              <div className="absolute inset-0 flex items-center justify-center text-white text-sm">
                <Loader2 className="w-5 h-5 animate-spin mr-2" />
                Starting camera…
              </div>
            ) : null}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setSelfieOpen(false);
                stopCamera();
              }}
            >
              <X className="w-4 h-4 mr-1" />
              Cancel
            </Button>
            <Button
              onClick={confirmSelfie}
              disabled={busy || !cameraReady}
              className="bg-slate-900 hover:bg-slate-950 text-white"
            >
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Camera className="w-4 h-4 mr-2" />}
              Capture &amp; submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
