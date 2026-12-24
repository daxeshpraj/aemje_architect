import { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { RefreshCcw } from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

function formatIst(value) {
  if (!value) return "-";
  const raw = String(value);
  const iso = /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shortDevice(ua) {
  if (!ua) return "-";
  return ua.length > 72 ? `${ua.slice(0, 72)}…` : ua;
}

function apiError(err, fallback) {
  const detail = err.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

const ActiveSessions = () => {
  const [tab, setTab] = useState("sessions");
  const [sessions, setSessions] = useState([]);
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("");
  const [failedOnly, setFailedOnly] = useState(false);

  const loadSessions = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API}/admin/sessions`);
      setSessions(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      toast.error(apiError(err, "Failed to load sessions"));
    } finally {
      setLoading(false);
    }
  };

  const loadLog = async () => {
    setLoading(true);
    try {
      const params = {};
      if (username.trim()) params.username = username.trim();
      if (failedOnly) params.success = false;
      const res = await axios.get(`${API}/admin/login-log`, { params });
      setLog(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      toast.error(apiError(err, "Failed to load the login log"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tab === "sessions") loadSessions();
    else loadLog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const revokeOne = async (id) => {
    try {
      await axios.post(`${API}/admin/sessions/${id}/revoke`);
      toast.success("Session logged out");
      loadSessions();
    } catch (err) {
      toast.error(apiError(err, "Could not log out that session"));
    }
  };

  const revokeUser = async (userId, name) => {
    if (!window.confirm(`Log out all sessions of ${name}?`)) return;
    try {
      await axios.post(`${API}/admin/users/${userId}/sessions/revoke-all`);
      toast.success("User sessions logged out");
      loadSessions();
    } catch (err) {
      toast.error(apiError(err, "Could not log out that user"));
    }
  };

  const revokeOthers = async () => {
    if (!window.confirm("Log out everyone else? Your current session stays signed in.")) return;
    try {
      const res = await axios.post(`${API}/admin/sessions/revoke-all`);
      toast.success(`Logged out ${res.data?.revoked ?? 0} session(s)`);
      loadSessions();
    } catch (err) {
      toast.error(apiError(err, "Could not log out other sessions"));
    }
  };

  return (
    <div className="space-y-4" data-testid="active-sessions-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Active sessions</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">Signed-in devices and the login log.</p>
        </div>
        <button
          type="button"
          onClick={() => (tab === "sessions" ? loadSessions() : loadLog())}
          className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
          title="Refresh"
        >
          <RefreshCcw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab("sessions")}
          className={`px-3 py-1.5 rounded-lg text-sm ${tab === "sessions" ? "bg-slate-900 text-white" : "border border-gray-200 dark:border-gray-700"}`}
        >
          Sessions
        </button>
        <button
          type="button"
          onClick={() => setTab("log")}
          className={`px-3 py-1.5 rounded-lg text-sm ${tab === "log" ? "bg-slate-900 text-white" : "border border-gray-200 dark:border-gray-700"}`}
        >
          Login log
        </button>
      </div>

      {tab === "sessions" ? (
        <div className="bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-800 overflow-x-auto">
          <div className="p-3 flex justify-end">
            <button
              type="button"
              onClick={revokeOthers}
              className="px-3 py-1.5 rounded-lg text-sm bg-red-600 text-white"
            >
              Log out everyone else
            </button>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800 text-left">
              <tr>
                <th className="px-4 py-2">User</th>
                <th className="px-4 py-2">Logged in at</th>
                <th className="px-4 py-2">Last seen</th>
                <th className="px-4 py-2">IP</th>
                <th className="px-4 py-2">Device</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {sessions.length === 0 ? (
                <tr><td className="px-4 py-6 text-gray-500" colSpan={6}>{loading ? "Loading…" : "No active sessions."}</td></tr>
              ) : sessions.map((row) => (
                <tr key={row.id} className="border-t border-gray-100 dark:border-gray-800">
                  <td className="px-4 py-2">{row.full_name || row.username}<div className="text-xs text-gray-500">{row.username}</div></td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatIst(row.created_at)}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatIst(row.last_seen_at)}</td>
                  <td className="px-4 py-2">{row.ip || "-"}</td>
                  <td className="px-4 py-2" title={row.device || ""}>{shortDevice(row.device)}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-right">
                    <button type="button" onClick={() => revokeOne(row.id)} className="text-red-600 text-xs font-medium mr-3">Log out</button>
                    <button type="button" onClick={() => revokeUser(row.user_id, row.username)} className="text-red-600 text-xs font-medium">Log out all of this user</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-3 items-center">
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Filter by username"
              className="px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
            />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} />
              Failed only
            </label>
            <button type="button" onClick={loadLog} className="px-3 py-2 rounded-lg text-sm bg-slate-900 text-white">Apply</button>
          </div>
          <div className="bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-800 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800 text-left">
                <tr>
                  <th className="px-4 py-2">Time (IST)</th>
                  <th className="px-4 py-2">Username tried</th>
                  <th className="px-4 py-2">Result</th>
                  <th className="px-4 py-2">IP</th>
                </tr>
              </thead>
              <tbody>
                {log.length === 0 ? (
                  <tr><td className="px-4 py-6 text-gray-500" colSpan={4}>{loading ? "Loading…" : "No login attempts."}</td></tr>
                ) : log.map((row) => (
                  <tr key={row.id} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="px-4 py-2 whitespace-nowrap">{formatIst(row.created_at)}</td>
                    <td className="px-4 py-2">{row.username_tried}</td>
                    <td className="px-4 py-2">{row.success ? "OK" : row.reason}</td>
                    <td className="px-4 py-2">{row.ip || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default ActiveSessions;
