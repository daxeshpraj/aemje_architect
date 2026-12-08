import React, { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Database, Download, Trash2, RefreshCcw, Plus, HardDrive } from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const formatBytes = (bytes) => {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDate = (iso) => {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const DatabaseBackup = () => {
  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyFile, setBusyFile] = useState(null);

  const fetchBackups = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API}/admin/backups`);
      setBackups(res.data || []);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to load backups");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBackups();
  }, []);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const res = await axios.post(`${API}/admin/backups`);
      toast.success(`Backup created: ${res.data.filename}`);
      await fetchBackups();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Backup failed");
    } finally {
      setCreating(false);
    }
  };

  const handleDownload = async (filename) => {
    setBusyFile(filename);
    try {
      const res = await axios.get(`${API}/admin/backups/${encodeURIComponent(filename)}`, {
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success("Download started");
    } catch (err) {
      toast.error("Failed to download backup");
    } finally {
      setBusyFile(null);
    }
  };

  const handleDelete = async (filename) => {
    if (!window.confirm(`Delete backup ${filename}?`)) return;
    setBusyFile(filename);
    try {
      await axios.delete(`${API}/admin/backups/${encodeURIComponent(filename)}`);
      toast.success("Backup deleted");
      await fetchBackups();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to delete backup");
    } finally {
      setBusyFile(null);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Database className="w-6 h-6 text-slate-900" />
            Database Backup
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Create on-demand PostgreSQL backups and download previous dumps. Restore remains a manual/server operation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={fetchBackups}
            disabled={loading || creating}
            className="p-2 text-gray-500 hover:text-slate-900 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            onClick={handleCreate}
            disabled={creating}
            className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-bold hover:bg-slate-950 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {creating ? "Creating..." : "Create Backup"}
          </button>
        </div>
      </div>

      <div className="bg-slate-50 dark:bg-gray-900 border border-slate-200 dark:border-gray-800 rounded-xl p-4 flex items-start gap-3">
        <HardDrive className="w-5 h-5 text-slate-600 mt-0.5" />
        <div className="text-sm text-slate-600 dark:text-slate-300">
          Backups are stored on the server under <span className="font-semibold">backup/</span> as
          <code className="mx-1 text-xs bg-white dark:bg-gray-800 px-1.5 py-0.5 rounded border">aemje_architect_db_YYYYMMDD_HHMMSS.backup</code>
          files. Daily scheduled backups use the same folder.
        </div>
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
            <thead className="bg-gray-50/80 dark:bg-gray-800/50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Filename</th>
                <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 uppercase">Size</th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Created</th>
                <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {loading && (
                <tr>
                  <td colSpan="4" className="px-6 py-10 text-center text-sm text-gray-500">
                    Loading backups...
                  </td>
                </tr>
              )}
              {!loading && backups.length === 0 && (
                <tr>
                  <td colSpan="4" className="px-6 py-10 text-center text-sm text-gray-500 italic">
                    No backups found. Click Create Backup to generate the first dump.
                  </td>
                </tr>
              )}
              {!loading &&
                backups.map((item) => (
                  <tr key={item.filename} className="hover:bg-gray-50/60 dark:hover:bg-gray-800/40">
                    <td className="px-6 py-4 text-sm font-medium text-gray-900 dark:text-gray-100">{item.filename}</td>
                    <td className="px-6 py-4 text-sm text-right text-gray-700 dark:text-gray-300">{formatBytes(item.size)}</td>
                    <td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-300">{formatDate(item.modified_at)}</td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          onClick={() => handleDownload(item.filename)}
                          disabled={busyFile === item.filename || creating}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" /> Download
                        </button>
                        <button
                          onClick={() => handleDelete(item.filename)}
                          disabled={busyFile === item.filename || creating}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default DatabaseBackup;
