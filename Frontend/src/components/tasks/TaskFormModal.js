import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  API,
  PRIORITY_OPTIONS,
  RECURRENCE_OPTIONS,
  formatDetail,
  getStoredUser,
  istLocalToUtcIso,
  istParts,
} from "./taskUtils";

const emptyForm = (userId) => ({
  title: "",
  description: "",
  assignee_id: userId || "",
  reviewer_id: "",
  due_date: "",
  due_time: "18:00",
  priority: "MEDIUM",
  rank: 50,
  recurrence: "NONE",
  project_id: "",
  checklist: [],
  template_id: "",
  reminders: [],
});

export default function TaskFormModal({
  open,
  onOpenChange,
  taskId,
  users,
  projects,
  templates,
  onSaved,
}) {
  const user = getStoredUser();
  const [form, setForm] = useState(() => emptyForm(user?.id));
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [newItem, setNewItem] = useState("");

  const isEdit = Boolean(taskId);

  useEffect(() => {
    if (!open) return;
    if (!taskId) {
      setForm(emptyForm(user?.id));
      setNewItem("");
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await axios.get(`${API}/tasks/${taskId}`);
        if (cancelled) return;
        const t = res.data;
        const due = istParts(t.due_at);
        setForm({
          title: t.title || "",
          description: t.description || "",
          assignee_id: t.assignee_id || user?.id || "",
          reviewer_id: t.reviewer_id || "",
          due_date: due.date,
          due_time: due.time || "18:00",
          priority: t.priority || "MEDIUM",
          rank: t.rank ?? 50,
          recurrence: t.recurrence || "NONE",
          project_id: t.project_id || "",
          checklist: (t.checklist || []).map((c) => ({
            id: c.id,
            text: c.text,
            is_done: !!c.is_done,
          })),
          template_id: "",
          reminders: (t.reminders || []).map((r) => {
            const p = istParts(r.remind_at);
            return { date: p.date, time: p.time || "09:00" };
          }),
        });
      } catch (e) {
        toast.error(formatDetail(e.response?.data?.detail) || "Failed to load task");
        onOpenChange(false);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, taskId, user?.id, onOpenChange]);

  const reviewerOptions = useMemo(
    () => (users || []).filter((u) => u.id !== form.assignee_id),
    [users, form.assignee_id]
  );

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const addChecklistLine = () => {
    const text = newItem.trim();
    if (!text) return;
    setForm((prev) => ({
      ...prev,
      checklist: [...prev.checklist, { text, is_done: false }],
    }));
    setNewItem("");
  };

  const removeChecklistLine = (idx) => {
    setForm((prev) => ({
      ...prev,
      checklist: prev.checklist.filter((_, i) => i !== idx),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) {
      toast.error("Title is required");
      return;
    }
    if (form.reviewer_id && form.reviewer_id === form.assignee_id) {
      toast.error("Reviewer must differ from assignee");
      return;
    }
    const rank = Number(form.rank);
    if (!Number.isFinite(rank) || rank < 1 || rank > 99) {
      toast.error("Rank must be 1–99");
      return;
    }

    const due_at = form.due_date
      ? istLocalToUtcIso(form.due_date, form.due_time || "00:00")
      : null;

    // ISO UTC strings ending in Z (same shape as API / manual test).
    const reminders = (form.reminders || [])
      .filter((r) => r.date)
      .map((r) => istLocalToUtcIso(r.date, r.time || "09:00"))
      .filter(Boolean);

    const payload = {
      title: form.title.trim(),
      description: form.description?.trim() || null,
      assignee_id: form.assignee_id || user?.id,
      reviewer_id: form.reviewer_id || null,
      priority: form.priority,
      rank,
      recurrence: form.recurrence,
      project_id: form.project_id || null,
      due_at,
    };
    // Optional on create; on edit always send (replace semantics, incl. clear).
    if (isEdit || reminders.length > 0) {
      payload.reminders = reminders;
    }

    setSaving(true);
    try {
      let id = taskId;
      if (isEdit) {
        await axios.patch(`${API}/tasks/${taskId}`, payload);
        toast.success("Task updated");
      } else {
        const res = await axios.post(`${API}/tasks`, payload);
        id = res.data.id;
        toast.success(`Created ${res.data.code}`);
        if (form.template_id) {
          await axios.post(`${API}/tasks/${id}/checklist/import`, {
            template_id: form.template_id,
          });
        }
        for (const item of form.checklist) {
          if (!item.text?.trim()) continue;
          await axios.post(`${API}/tasks/${id}/checklist`, {
            text: item.text.trim(),
          });
        }
      }

      if (isEdit) {
        const existingIds = new Set(
          form.checklist.filter((c) => c.id).map((c) => c.id)
        );
        for (const item of form.checklist) {
          if (item.id) continue;
          if (!item.text?.trim()) continue;
          await axios.post(`${API}/tasks/${id}/checklist`, {
            text: item.text.trim(),
          });
        }
        void existingIds;
      }

      onSaved?.(id);
      onOpenChange(false);
    } catch (err) {
      toast.error(formatDetail(err.response?.data?.detail) || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit task" : "New task"}</DialogTitle>
        </DialogHeader>
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="task-title">Title</Label>
              <Input
                id="task-title"
                value={form.title}
                onChange={(e) => setField("title", e.target.value)}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Assignee</Label>
                <Select
                  value={form.assignee_id || undefined}
                  onValueChange={(v) => setField("assignee_id", v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Assignee" />
                  </SelectTrigger>
                  <SelectContent>
                    {(users || []).map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name || u.full_name || u.username}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Reviewer</Label>
                <Select
                  value={form.reviewer_id || "__none__"}
                  onValueChange={(v) =>
                    setField("reviewer_id", v === "__none__" ? "" : v)
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None</SelectItem>
                    {reviewerOptions.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name || u.full_name || u.username}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Due date (IST)</Label>
                <Input
                  type="date"
                  value={form.due_date}
                  onChange={(e) => setField("due_date", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Due time (IST)</Label>
                <Input
                  type="time"
                  value={form.due_time}
                  onChange={(e) => setField("due_time", e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>Priority</Label>
                <Select
                  value={form.priority}
                  onValueChange={(v) => setField("priority", v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITY_OPTIONS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Rank (1–99)</Label>
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={form.rank}
                  onChange={(e) => setField("rank", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Repeats</Label>
                <Select
                  value={form.recurrence}
                  onValueChange={(v) => setField("recurrence", v)}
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
            </div>

            <div className="space-y-1.5">
              <Label>Project</Label>
              <Select
                value={form.project_id || "__none__"}
                onValueChange={(v) =>
                  setField("project_id", v === "__none__" ? "" : v)
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="None" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">None</SelectItem>
                  {(projects || []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea
                rows={3}
                value={form.description}
                onChange={(e) => setField("description", e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Reminders (IST)</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      reminders: [
                        ...prev.reminders,
                        { date: "", time: "09:00" },
                      ],
                    }))
                  }
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Add
                </Button>
              </div>
              {(form.reminders || []).map((rem, idx) => (
                <div key={`rem-${idx}`} className="flex items-end gap-2">
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs">Date</Label>
                    <Input
                      type="date"
                      value={rem.date}
                      onChange={(e) => {
                        const date = e.target.value;
                        setForm((prev) => {
                          const reminders = [...prev.reminders];
                          reminders[idx] = { ...reminders[idx], date };
                          return { ...prev, reminders };
                        });
                      }}
                    />
                  </div>
                  <div className="w-28 space-y-1">
                    <Label className="text-xs">Time</Label>
                    <Input
                      type="time"
                      value={rem.time || "09:00"}
                      onChange={(e) => {
                        const time = e.target.value;
                        setForm((prev) => {
                          const reminders = [...prev.reminders];
                          reminders[idx] = { ...reminders[idx], time };
                          return { ...prev, reminders };
                        });
                      }}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        reminders: prev.reminders.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <Label>Checklist</Label>
              {!isEdit && (
                <Select
                  value={form.template_id || "__none__"}
                  onValueChange={(v) =>
                    setField("template_id", v === "__none__" ? "" : v)
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Import from template" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No template</SelectItem>
                    {(templates || []).map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <ul className="space-y-1">
                {form.checklist.map((item, idx) => (
                  <li
                    key={item.id || `new-${idx}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <span className="flex-1 truncate text-gray-800 dark:text-gray-200">
                      {item.text}
                    </span>
                    {!item.id && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => removeChecklistLine(idx)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <Input
                  placeholder="Add checklist item"
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addChecklistLine();
                    }
                  }}
                />
                <Button type="button" variant="outline" onClick={addChecklistLine}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isEdit ? "Save" : "Create"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
