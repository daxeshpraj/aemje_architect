import { useState } from "react";
import axios from "axios";
import { toast } from "sonner";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

/**
 * Password confirm for hide / unhide. One password covers the whole selection.
 * mode: "hide" | "unhide"
 */
const HideProjectsDialog = ({ mode, projectIds, onClose, onDone }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const count = projectIds.length;
  const hiding = mode === "hide";

  const submit = async (e) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await axios.post(`${API}/projects/${hiding ? "hide" : "unhide"}`, {
        project_ids: projectIds,
        password,
      });
      const changed = res.data?.changed ?? 0;
      const skipped = res.data?.skipped ?? 0;
      toast.success(
        hiding
          ? `${changed} hidden (${skipped} skipped)`
          : `${changed} unhidden (${skipped} skipped)`
      );
      onDone?.();
    } catch (err) {
      const status = err.response?.status;
      if (status === 403) {
        setError("Password incorrect");
      } else if (status === 429) {
        setError("Too many attempts. Try again in 15 min.");
      } else if (status === 404) {
        toast.error("A project was not found. Refreshing the list.");
        onDone?.();
      } else {
        setError(err.response?.data?.detail || "Could not update projects");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <form
        onSubmit={submit}
        className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full p-6 space-y-4"
      >
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">
          {hiding ? "Hide" : "Unhide"} {count} project{count === 1 ? "" : "s"}
        </h2>
        <p className="text-sm text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-lg p-3">
          {hiding
            ? "They will disappear for everyone, including from all totals."
            : "They will appear again for everyone, including in all totals."}
        </p>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
          Your password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
            autoFocus
          />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm border border-gray-200 dark:border-gray-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!password || busy}
            className="px-4 py-2 rounded-lg text-sm bg-slate-900 text-white disabled:opacity-50"
          >
            {busy ? "Please wait…" : hiding ? "Hide" : "Unhide"}
          </button>
        </div>
      </form>
    </div>
  );
};

export default HideProjectsDialog;
