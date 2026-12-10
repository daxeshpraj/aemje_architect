import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Paperclip,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  API,
  RECURRENCE_OPTIONS,
  canDeleteTask,
  canEditTask,
  canFullEditTask,
  canSendForChecking,
  completeOrSendForChecking,
  formatActivityLine,
  formatAxiosError,
  formatIstDateTime,
  getStoredUser,
  istLocalToUtcIso,
  istParts,
  reviewBadgeInfo,
  setTaskCodeInUrl,
  taskNeedsChecker,
  todayIstYmd,
  uploadFileUrl,
  SIMPLE_PRIORITIES,
} from "./taskUtils";
import { refreshNotifications } from "@/lib/notificationAlerts";

function isImageMime(mime, name) {
  if (mime && mime.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(name || "");
}

export default function TaskDetail({
  taskId,
  taskCode,
  statuses = [],
  people = [],
  projects = [],
  templates = [],
  isTasksAdmin = false,
  reportUserIds = [],
  onClose,
  onChanged,
}) {
  const [user] = useState(() => getStoredUser());
  const [task, setTask] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [comment, setComment] = useState("");
  const [commentFile, setCommentFile] = useState(null);
  const [newCheckText, setNewCheckText] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const feedRef = useRef(null);
  const fileInputRef = useRef(null);

  const statusNames = useMemo(() => {
    const m = {};
    for (const s of statuses) m[s.id] = s.name;
    return m;
  }, [statuses]);

  const completionStatus = useMemo(
    () => statuses.find((s) => s.automation === "COMPLETION"),
    [statuses]
  );

  const load = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    try {
      const res = await axios.get(`${API}/tasks/${taskId}`);
      setTask(res.data);
      if (res.data?.code) setTaskCodeInUrl(res.data.code);
    } catch (e) {
      toast.error(formatAxiosError(e, "Failed to load task"));
      onClose?.();
    } finally {
      setLoading(false);
    }
  }, [taskId, onClose]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!feedRef.current) return;
    feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [task?.activity]);

  const fullEdit = canFullEditTask(task, user, { isTasksAdmin, reportUserIds });
  const statusEdit = canEditTask(task, user, { isTasksAdmin, reportUserIds });
  const canDelete = canDeleteTask(task, user, { isTasksAdmin });
  const isReviewer = task && user && task.reviewer_id === user.id;
  const canSendReview = canSendForChecking(task, user);
  const canDecideReview = isReviewer && task?.review_status === "SENT";
  const needsChecker = taskNeedsChecker(task);
  const showMarkDone =
    fullEdit &&
    completionStatus &&
    task &&
    task.status_id !== completionStatus.id &&
    (!needsChecker || isTasksAdmin);

  const returnComment = useMemo(() => {
    if (!task || task.review_status !== "RETURNED") return null;
    const acts = [...(task.activity || [])].reverse();
    const hit = acts.find(
      (a) => a.type === "REVIEW_DECIDED" && a.to_value === "RETURNED"
    );
    return hit?.comment_text || null;
  }, [task]);

  const checklist = Array.isArray(task?.checklist) ? task.checklist : [];
  const doneCount = checklist.filter((c) => c && c.is_done).length;
  const progressPct = checklist.length
    ? Math.round((doneCount / checklist.length) * 100)
    : 0;

  const activityChrono = useMemo(() => {
    const acts = [...(task?.activity || [])];
    acts.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return acts;
  }, [task?.activity]);

  const patch = async (body, { silent } = {}) => {
    if (!task) return null;
    setSaving(true);
    try {
      const res = await axios.patch(`${API}/tasks/${task.id}`, body);
      setTask(res.data);
      if (!silent) toast.success("Saved");
      onChanged?.();
      return res.data;
    } catch (e) {
      toast.error(formatAxiosError(e, "Update failed"));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    setTaskCodeInUrl("");
    onClose?.();
  };

  const copyLink = async () => {
    const code = task?.code || taskCode;
    if (!code) return;
    const sp = new URLSearchParams(window.location.search);
    sp.set("task", code);
    const url = `${window.location.origin}${window.location.pathname}?${sp.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy link");
    }
  };

  const markDone = async () => {
    if (!completionStatus) {
      toast.error("No completion status configured");
      return;
    }
    setSaving(true);
    try {
      const result = await completeOrSendForChecking(task, {
        completionStatusId: completionStatus.id,
        isTasksAdmin,
      });
      if (result.kind === "error") {
        toast.error(formatAxiosError(result.error, "Could not update"));
        return;
      }
      if (result.data) setTask(result.data);
      if (result.kind === "sent") toast.success("Sent for checking");
      else toast.success("Marked done");
      if (result.kind === "sent" || result.kind === "done") refreshNotifications();
      onChanged?.();
    } finally {
      setSaving(false);
    }
  };

  const sendForReview = async () => {
    setSaving(true);
    try {
      await axios.post(`${API}/tasks/${task.id}/send-for-review`);
      toast.success("Sent for checking");
      refreshNotifications();
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Could not send for checking"));
    } finally {
      setSaving(false);
    }
  };

  const decideReview = async (decision) => {
    let note = "";
    if (decision === "RETURN") {
      note = window.prompt("Why are you sending it back?", "") || "";
      if (!note.trim()) {
        toast.error("Please give a reason");
        return;
      }
    }
    setSaving(true);
    try {
      const res = await axios.post(`${API}/tasks/${task.id}/review`, {
        decision,
        comment: note || null,
      });
      setTask(res.data);
      toast.success(decision === "APPROVE" ? "Approved" : "Sent back");
      refreshNotifications();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Review failed"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete ${task.code}? This cannot be undone.`)) return;
    setSaving(true);
    try {
      await axios.delete(`${API}/tasks/${task.id}`);
      toast.success("Deleted");
      onChanged?.();
      handleClose();
    } catch (e) {
      toast.error(formatAxiosError(e, "Delete failed"));
      setSaving(false);
    }
  };

  const saveDue = async (date, time) => {
    if (!date) {
      await patch({ due_at: null });
      return;
    }
    await patch({ due_at: istLocalToUtcIso(date, time || "00:00") });
  };

  const saveReminders = async (rows) => {
    const reminders = rows
      .filter((r) => r.date)
      .map((r) => istLocalToUtcIso(r.date, r.time || "09:00"))
      .filter(Boolean);
    await patch({ reminders }, { silent: true });
    toast.success("Reminders updated");
  };

  const addChecklist = async () => {
    const text = newCheckText.trim();
    if (!text) return;
    try {
      await axios.post(`${API}/tasks/${task.id}/checklist`, { text });
      setNewCheckText("");
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Add failed"));
    }
  };

  const updateChecklist = async (itemId, body) => {
    try {
      await axios.patch(`${API}/tasks/${task.id}/checklist/${itemId}`, body);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Update failed"));
    }
  };

  const deleteChecklist = async (itemId) => {
    try {
      await axios.delete(`${API}/tasks/${task.id}/checklist/${itemId}`);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Delete failed"));
    }
  };

  const importTemplate = async (templateId) => {
    if (!templateId) return;
    try {
      await axios.post(`${API}/tasks/${task.id}/checklist/import`, {
        template_id: templateId,
      });
      toast.success("Template imported");
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Import failed"));
    }
  };

  const uploadFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    for (const file of files) {
      try {
        const fd = new FormData();
        fd.append("file", file);
        const up = await axios.post(`${API}/upload?folder=tasks`, fd);
        await axios.post(`${API}/tasks/${task.id}/attachments`, {
          file_url: up.data.url,
          file_name: file.name,
          mime_type: file.type || null,
          size: file.size,
        });
      } catch (e) {
        toast.error(formatAxiosError(e, `Upload failed: ${file.name}`));
      }
    }
    toast.success("Attachment(s) added");
    await load();
    onChanged?.();
  };

  const deleteAttachment = async (attId) => {
    try {
      await axios.delete(`${API}/tasks/${task.id}/attachments/${attId}`);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Delete failed"));
    }
  };

  const submitComment = async () => {
    const text = comment.trim();
    if (!text) return;
    let attachment_url = null;
    try {
      if (commentFile) {
        const fd = new FormData();
        fd.append("file", commentFile);
        const up = await axios.post(`${API}/upload?folder=tasks`, fd);
        attachment_url = up.data.url;
      }
      await axios.post(`${API}/tasks/${task.id}/comments`, {
        text,
        attachment_url,
      });
      setComment("");
      setCommentFile(null);
      refreshNotifications();
      await load();
    } catch (e) {
      toast.error(formatAxiosError(e, "Comment failed"));
    }
  };

  const due = istParts(task?.due_at);
  const reminderRows = (task?.reminders || []).map((r) => {
    const p = istParts(r.remind_at);
    return { id: r.id, date: p.date, time: p.time || "09:00" };
  });
  const badge = reviewBadgeInfo(task?.review_status);

  if (!taskId) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <button
        type="button"
        className="absolute inset-0 hidden cursor-default sm:block"
        aria-label="Close overlay"
        onClick={handleClose}
      />
      <div className="relative z-10 flex h-full w-full max-w-5xl flex-col border-l border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-950 sm:max-w-5xl">
        {loading || !task ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-800">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-mono text-xs text-gray-500">{task.code}</p>
                  {fullEdit ? (
                    <Input
                      className="h-9 text-lg font-semibold"
                      defaultValue={task.title}
                      key={`title-${task.id}-${task.updated_at}`}
                      disabled={saving}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== task.title) patch({ title: v });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
                    />
                  ) : (
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                      {task.title}
                    </h2>
                  )}
                </div>
                <Select
                  value={task.status_id}
                  disabled={!statusEdit || saving}
                  onValueChange={async (v) => {
                    const st = statuses.find((s) => s.id === v);
                    const toDone = !!(
                      st &&
                      (st.is_done || st.automation === "COMPLETION")
                    );
                    if (toDone) {
                      setSaving(true);
                      try {
                        const result = await completeOrSendForChecking(task, {
                          completionStatusId: v,
                          isTasksAdmin,
                        });
                        if (result.kind === "error") {
                          toast.error(
                            formatAxiosError(result.error, "Could not update")
                          );
                          return;
                        }
                        if (result.data) setTask(result.data);
                        toast.success(
                          result.kind === "sent"
                            ? "Sent for checking"
                            : "Marked done"
                        );
                        onChanged?.();
                      } finally {
                        setSaving(false);
                      }
                      return;
                    }
                    patch({ status_id: v });
                  }}
                >
                  <SelectTrigger className="w-[10rem]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statuses.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        <span className="flex items-center gap-2">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ background: s.colour }}
                          />
                          {s.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex flex-wrap gap-1.5">
                  {showMarkDone && (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10"
                      variant="outline"
                      disabled={saving}
                      onClick={markDone}
                    >
                      <CheckCircle2 className="mr-1 h-4 w-4" />
                      Mark done
                    </Button>
                  )}
                  {canSendReview && (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10"
                      variant="outline"
                      disabled={saving}
                      onClick={sendForReview}
                    >
                      <Send className="mr-1 h-4 w-4" />
                      Send for checking
                    </Button>
                  )}
                  {canDecideReview && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-10"
                        disabled={saving}
                        onClick={() => decideReview("APPROVE")}
                      >
                        <Check className="mr-1 h-4 w-4" />
                        Approve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-10"
                        variant="outline"
                        disabled={saving}
                        onClick={() => decideReview("RETURN")}
                      >
                        <XCircle className="mr-1 h-4 w-4" />
                        Send back
                      </Button>
                    </>
                  )}
                  <Button type="button" size="sm" className="min-h-10" variant="ghost" onClick={copyLink}>
                    <Copy className="mr-1 h-4 w-4" />
                    Copy link
                  </Button>
                  {canDelete && (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10 text-red-600"
                      variant="ghost"
                      disabled={saving}
                      onClick={handleDelete}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      Delete
                    </Button>
                  )}
                  <Button type="button" size="icon" className="min-h-10 min-w-10" variant="ghost" onClick={handleClose}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span>
                  Added by {task.created_by_name || "—"} ·{" "}
                  {formatIstDateTime(task.created_at)}
                </span>
                {badge && (
                  <Badge className={badge.className} variant="secondary">
                    {badge.label}
                    {returnComment ? ` — ${returnComment}` : ""}
                  </Badge>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-0 overflow-y-auto lg:grid-cols-[1.2fr_0.9fr] lg:overflow-hidden">
              {/* Left */}
              <div className="overflow-y-auto border-r border-gray-200 p-4 dark:border-gray-800">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Assign to</Label>
                    <Select
                      value={task.assignee_id}
                      disabled={!fullEdit || saving}
                      onValueChange={(v) => patch({ assignee_id: v })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {people.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {(fullEdit || task.reviewer_id) && (
                  <div className="space-y-1">
                    <Label className="text-xs">Who checks it?</Label>
                    <Select
                      value={task.reviewer_id || "__none__"}
                      disabled={!fullEdit || saving}
                      onValueChange={(v) =>
                        patch({ reviewer_id: v === "__none__" ? null : v })
                      }
                    >
                      <SelectTrigger className="min-h-11">
                        <SelectValue placeholder="Nobody" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Nobody</SelectItem>
                        {people
                          .filter((p) => p.id !== task.assignee_id)
                          .map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs">Due date</Label>
                    <Input
                      type="date"
                      disabled={!fullEdit || saving}
                      defaultValue={due.date}
                      key={`due-d-${task.due_at}`}
                      onBlur={(e) => {
                        const date = e.target.value;
                        const timeEl = e.target.parentElement?.parentElement?.querySelector(
                          'input[type="time"]'
                        );
                        saveDue(date, timeEl?.value || due.time || "00:00");
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Due time</Label>
                    <Input
                      type="time"
                      disabled={!fullEdit || saving}
                      defaultValue={due.time || ""}
                      key={`due-t-${task.due_at}`}
                      onBlur={(e) => {
                        const time = e.target.value;
                        const dateEl = e.target.parentElement?.parentElement?.querySelector(
                          'input[type="date"]'
                        );
                        const date = dateEl?.value || due.date;
                        if (date) saveDue(date, time);
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Priority</Label>
                    <Select
                      value={
                        task.priority === "CRITICAL" ? "HIGH" : task.priority
                      }
                      disabled={!fullEdit || saving}
                      onValueChange={(v) => patch({ priority: v })}
                    >
                      <SelectTrigger className="min-h-11">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SIMPLE_PRIORITIES.map((p) => (
                          <SelectItem key={p.value} value={p.value}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Repeat</Label>
                    <Select
                      value={task.recurrence || "NONE"}
                      disabled={!fullEdit || saving}
                      onValueChange={(v) => patch({ recurrence: v })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RECURRENCE_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Project</Label>
                    <Select
                      value={task.project_id || "__none__"}
                      disabled={!fullEdit || saving}
                      onValueChange={(v) =>
                        patch({ project_id: v === "__none__" ? null : v })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="None" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">None</SelectItem>
                        {projects.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Reminders */}
                <div className="mt-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Reminders</Label>
                    {fullEdit && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={saving}
                        onClick={() =>
                          saveReminders([
                            ...reminderRows,
                            { date: todayIstYmd(), time: "09:00" },
                          ])
                        }
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" />
                        Add
                      </Button>
                    )}
                  </div>
                  {!reminderRows.length && (
                    <p className="text-xs text-gray-500">No reminders</p>
                  )}
                  {reminderRows.map((rem, idx) => (
                    <div key={rem.id || idx} className="flex items-end gap-2">
                      <Input
                        type="date"
                        className="flex-1"
                        disabled={!fullEdit || saving}
                        defaultValue={rem.date}
                        onBlur={(e) => {
                          const next = reminderRows.map((r, i) =>
                            i === idx ? { ...r, date: e.target.value } : r
                          );
                          saveReminders(next);
                        }}
                      />
                      <Input
                        type="time"
                        className="w-28"
                        disabled={!fullEdit || saving}
                        defaultValue={rem.time}
                        onBlur={(e) => {
                          const next = reminderRows.map((r, i) =>
                            i === idx ? { ...r, time: e.target.value } : r
                          );
                          saveReminders(next);
                        }}
                      />
                      {fullEdit && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() =>
                            saveReminders(reminderRows.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>

                {/* Description */}
                <div className="mt-4 space-y-1">
                  <Label className="text-xs">Notes</Label>
                  <Textarea
                    rows={4}
                    disabled={!fullEdit || saving}
                    defaultValue={task.description || ""}
                    key={`desc-${task.updated_at}`}
                    onBlur={(e) => {
                      const v = e.target.value;
                      if (v !== (task.description || "")) {
                        patch({ description: v || null });
                      }
                    }}
                  />
                </div>

                {/* Checklist */}
                <div className="mt-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>
                      Checklist{" "}
                      <span className="text-gray-500">
                        ({doneCount}/{checklist.length})
                      </span>
                    </Label>
                    {fullEdit && templates.length > 0 && (
                      <Select onValueChange={importTemplate}>
                        <SelectTrigger className="h-10 w-[11rem]">
                          <SelectValue placeholder="Use a template" />
                        </SelectTrigger>
                        <SelectContent>
                          {templates.map((t) => (
                            <SelectItem key={t.id} value={t.id}>
                              {t.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  {checklist.length > 0 && (
                    <Progress value={progressPct} className="h-1.5" />
                  )}
                  <ul className="space-y-1.5">
                    {checklist.map((item) => (
                      <li key={item.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={!!item.is_done}
                          disabled={!fullEdit || saving}
                          onChange={(e) =>
                            updateChecklist(item.id, { is_done: e.target.checked })
                          }
                        />
                        {fullEdit ? (
                          <Input
                            className="h-8 flex-1"
                            defaultValue={item.text}
                            key={`cl-${item.id}-${item.text}`}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v && v !== item.text) {
                                updateChecklist(item.id, { text: v });
                              }
                            }}
                          />
                        ) : (
                          <span
                            className={`flex-1 text-sm ${
                              item.is_done ? "line-through text-gray-400" : ""
                            }`}
                          >
                            {item.text}
                          </span>
                        )}
                        {fullEdit && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            onClick={() => deleteChecklist(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {fullEdit && (
                    <div className="flex gap-2">
                      <Input
                        placeholder="Add item"
                        value={newCheckText}
                        onChange={(e) => setNewCheckText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addChecklist();
                          }
                        }}
                      />
                      <Button type="button" variant="outline" onClick={addChecklist}>
                        <Plus className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>

                {/* Attachments */}
                <div className="mt-5 space-y-2">
                  <Label>Attachments</Label>
                  {fullEdit && (
                    <div
                      className={`rounded-lg border-2 border-dashed p-4 text-center text-sm ${
                        dragOver
                          ? "border-sky-500 bg-sky-50 dark:bg-sky-950/30"
                          : "border-gray-300 dark:border-gray-700"
                      }`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(true);
                      }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOver(false);
                        uploadFiles(e.dataTransfer.files);
                      }}
                    >
                      <Upload className="mx-auto mb-1 h-5 w-5 text-gray-400" />
                      <p className="text-gray-500">Drop files here or</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="link"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        browse
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        multiple
                        onChange={(e) => {
                          uploadFiles(e.target.files);
                          e.target.value = "";
                        }}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(task.attachments || []).map((att) => {
                      const url = uploadFileUrl(att.file_url);
                      const img = isImageMime(att.mime_type, att.file_name);
                      return (
                        <div
                          key={att.id}
                          className="group relative overflow-hidden rounded-md border border-gray-200 dark:border-gray-700"
                        >
                          {img ? (
                            <img
                              src={url}
                              alt={att.file_name}
                              className="h-24 w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-24 items-center justify-center bg-gray-50 text-xs text-gray-500 dark:bg-gray-900">
                              <Paperclip className="mr-1 h-3.5 w-3.5" />
                              {att.file_name}
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-1 p-1.5 text-[11px]">
                            <span className="truncate">{att.file_name}</span>
                            <div className="flex shrink-0">
                              <a
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded p-1 hover:bg-gray-100 dark:hover:bg-gray-800"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </a>
                              {fullEdit && (
                                <button
                                  type="button"
                                  className="rounded p-1 text-red-600 hover:bg-gray-100 dark:hover:bg-gray-800"
                                  onClick={() => deleteAttachment(att.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right: activity */}
              <div className="flex min-h-[20rem] flex-col lg:min-h-0">
                <div className="border-b border-gray-200 px-4 py-2 text-sm font-semibold dark:border-gray-800">
                  Updates
                </div>
                <div ref={feedRef} className="flex-1 space-y-3 overflow-y-auto p-4">
                  {activityChrono.map((act) => {
                    if (act.type === "COMMENT") {
                      return (
                        <div
                          key={act.id}
                          className="rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-900"
                        >
                          <div className="mb-1 flex items-center justify-between text-xs text-gray-500">
                            <span className="font-medium text-gray-700 dark:text-gray-300">
                              {act.actor_name || "User"}
                            </span>
                            <span>{formatIstDateTime(act.created_at)}</span>
                          </div>
                          <p className="whitespace-pre-wrap text-gray-800 dark:text-gray-200">
                            {act.comment_text}
                          </p>
                          {act.attachment_url && (
                            <a
                              href={uploadFileUrl(act.attachment_url)}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-xs text-sky-600"
                            >
                              <Paperclip className="h-3 w-3" />
                              Attachment
                            </a>
                          )}
                        </div>
                      );
                    }
                    const line = formatActivityLine(act, { statusNames });
                    if (!line) return null;
                    return (
                      <div key={act.id} className="text-xs text-gray-500">
                        <span>{line}</span>
                        <span className="ml-2 opacity-70">
                          {formatIstDateTime(act.created_at)}
                        </span>
                      </div>
                    );
                  })}
                  {!activityChrono.length && (
                    <p className="text-sm text-gray-400">No activity yet</p>
                  )}
                </div>
                <div className="border-t border-gray-200 p-3 dark:border-gray-800">
                  <Textarea
                    rows={2}
                    className="text-base sm:text-sm"
                    placeholder="Write a note…"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                  />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <label className="flex min-h-10 cursor-pointer items-center gap-1 text-xs text-gray-500">
                      <Paperclip className="h-3.5 w-3.5" />
                      {commentFile ? commentFile.name : "Attach a file"}
                      <input
                        type="file"
                        className="hidden"
                        onChange={(e) => setCommentFile(e.target.files?.[0] || null)}
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10"
                      disabled={!comment.trim()}
                      onClick={submitComment}
                    >
                      Post
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
