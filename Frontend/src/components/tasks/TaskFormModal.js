import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Loader2, Plus, Trash2 } from "lucide-react";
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
import { refreshNotifications } from "@/lib/notificationAlerts";
import {
  API,
  RECURRENCE_OPTIONS,
  SIMPLE_PRIORITIES,
  formatAxiosError,
  getStoredUser,
  istLocalToUtcIso,
  istParts,
  todayIstYmd,
} from "./taskUtils";

const emptyForm = (userId) => ({
  title: "",
  description: "",
  assignee_id: userId || "",
  reviewer_id: "",
  due_date: todayIstYmd(),
  due_time: "",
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
  const [user] = useState(() => getStoredUser());
  const [form, setForm] = useState(() => emptyForm(user?.id));
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);

  const isEdit = Boolean(taskId);

  useEffect(() => {
    if (!open) return;
    if (!taskId) {
      setForm(emptyForm(user?.id));
      setNewItem("");
      setMoreOpen(false);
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
        const pri =
          t.priority === "CRITICAL" || t.priority === "HIGH" ? "HIGH" : t.priority || "MEDIUM";
        setForm({
          title: t.title || "",
          description: t.description || "",
          assignee_id: t.assignee_id || user?.id || "",
          reviewer_id: t.reviewer_id || "",
          due_date: due.date,
          due_time: due.time || "",
          priority: pri === "LOW" || pri === "MEDIUM" || pri === "HIGH" ? pri : "MEDIUM",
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
        setMoreOpen(
          !!(
            t.reviewer_id ||
            t.project_id ||
            t.description ||
            (t.checklist || []).length ||
            t.recurrence !== "NONE" ||
            (t.reminders || []).length
          )
        );
      } catch (e) {
        toast.error(formatAxiosError(e, "Could not load task"));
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
      toast.error("Please enter a title");
      return;
    }
    if (form.reviewer_id && form.reviewer_id === form.assignee_id) {
      toast.error("Who checks it must be someone else");
      return;
    }

    const due_at = form.due_date
      ? istLocalToUtcIso(form.due_date, form.due_time || "18:00")
      : null;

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
      rank: 50,
      recurrence: form.recurrence,
      project_id: form.project_id || null,
      due_at,
    };
    if (isEdit || reminders.length > 0) {
      payload.reminders = reminders;
    }

    setSaving(true);
    try {
      let id = taskId;
      if (isEdit) {
        await axios.patch(`${API}/tasks/${taskId}`, payload);
        toast.success("Saved");
      } else {
        const res = await axios.post(`${API}/tasks`, payload);
        id = res.data.id;
        toast.success("Task added");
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
        for (const item of form.checklist) {
          if (item.id) continue;
          if (!item.text?.trim()) continue;
          await axios.post(`${API}/tasks/${id}/checklist`, {
            text: item.text.trim(),
          });
        }
      }

      refreshNotifications();
      onSaved?.(id);
      onOpenChange(false);
    } catch (err) {
      toast.error(formatAxiosError(err, "Could not save"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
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
                className="min-h-11 text-base sm:text-sm"
                value={form.title}
                onChange={(e) => setField("title", e.target.value)}
                placeholder="What needs doing?"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label>Assign to</Label>
              <Select
                value={form.assignee_id || undefined}
                onValueChange={(v) => setField("assignee_id", v)}
              >
                <SelectTrigger className="min-h-11">
                  <SelectValue placeholder="Pick a person" />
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Due date</Label>
                <Input
                  type="date"
                  className="min-h-11"
                  value={form.due_date}
                  onChange={(e) => setField("due_date", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Time (optional)</Label>
                <Input
                  type="time"
                  className="min-h-11"
                  value={form.due_time}
                  onChange={(e) => setField("due_time", e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select
                value={form.priority}
                onValueChange={(v) => setField("priority", v)}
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

            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md py-2 text-left text-sm font-medium text-gray-700 dark:text-gray-200"
              onClick={() => setMoreOpen((v) => !v)}
            >
              {moreOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              More options
            </button>

            {moreOpen && (
              <div className="space-y-4 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                <div className="space-y-1.5">
                  <Label>Who checks it?</Label>
                  <Select
                    value={form.reviewer_id || "__none__"}
                    onValueChange={(v) =>
                      setField("reviewer_id", v === "__none__" ? "" : v)
                    }
                  >
                    <SelectTrigger className="min-h-11">
                      <SelectValue placeholder="Nobody" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Nobody</SelectItem>
                      {reviewerOptions.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.name || u.full_name || u.username}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Project</Label>
                  <Select
                    value={form.project_id || "__none__"}
                    onValueChange={(v) =>
                      setField("project_id", v === "__none__" ? "" : v)
                    }
                  >
                    <SelectTrigger className="min-h-11">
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
                  <Label>Notes</Label>
                  <Textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setField("description", e.target.value)}
                    placeholder="Extra details…"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Repeat</Label>
                  <Select
                    value={form.recurrence}
                    onValueChange={(v) => setField("recurrence", v)}
                  >
                    <SelectTrigger className="min-h-11">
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

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Reminder</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          reminders: [
                            ...prev.reminders,
                            { date: todayIstYmd(), time: "09:00" },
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
                      <Input
                        type="date"
                        className="min-h-11 flex-1"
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
                      <Input
                        type="time"
                        className="min-h-11 w-28"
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
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            reminders: prev.reminders.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <Label>Checklist</Label>
                  {!isEdit && (templates || []).length > 0 && (
                    <Select
                      value={form.template_id || "__none__"}
                      onValueChange={(v) =>
                        setField("template_id", v === "__none__" ? "" : v)
                      }
                    >
                      <SelectTrigger className="min-h-11">
                        <SelectValue placeholder="Use a template" />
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
                        <span className="flex-1 truncate">{item.text}</span>
                        {!item.id && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9"
                            onClick={() => removeChecklistLine(idx)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2">
                    <Input
                      className="min-h-11"
                      placeholder="Add a checklist step"
                      value={newItem}
                      onChange={(e) => setNewItem(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addChecklistLine();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      onClick={addChecklistLine}
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" className="min-h-11" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isEdit ? "Save" : "Add task"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
