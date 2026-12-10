import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCcw,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import TaskTable from "./TaskTable";
import TaskBoard from "./TaskBoard";
import TaskFormModal from "./TaskFormModal";
import TaskDetailPlaceholder from "./TaskDetailPlaceholder";
import {
  API,
  PRIORITY_OPTIONS,
  formatDetail,
  getStoredUser,
  readFiltersFromUrl,
  readViewMode,
  writeFiltersToUrl,
  writeViewMode,
} from "./taskUtils";

const PAGE_SIZE = 20;

const FILTER_DEFAULTS = {
  q: "",
  overdue: false,
  due_from: "",
  due_to: "",
  status_id: "",
  status_not: "",
  assignee_id: "",
  priority: "",
  project_id: "",
  page: 1,
};

export default function TasksPage({ title, scope }) {
  const user = getStoredUser();
  const [view, setView] = useState(() => readViewMode());
  const [filters, setFilters] = useState(() => ({
    ...FILTER_DEFAULTS,
    ...readFiltersFromUrl(),
  }));
  const [qInput, setQInput] = useState(() => readFiltersFromUrl().q || "");

  const [items, setItems] = useState([]);
  const [boardItems, setBoardItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [statuses, setStatuses] = useState([]);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [reportUserIds, setReportUserIds] = useState([]);

  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [detailTask, setDetailTask] = useState(null);
  const [isTasksAdmin, setIsTasksAdmin] = useState(user?.role === "ADMIN");

  const projectsById = useMemo(() => {
    const map = {};
    for (const p of projects) map[p.id] = p;
    return map;
  }, [projects]);

  const updateFilters = useCallback((patch) => {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      if (!("page" in patch)) next.page = 1;
      writeFiltersToUrl(next);
      return next;
    });
  }, []);

  const setViewMode = (mode) => {
    setView(mode);
    writeViewMode(mode);
  };

  const loadMeta = useCallback(async () => {
    const nextUsers = [];
    try {
      const perms = await axios.get(`${API}/permissions`);
      const role = user?.role;
      const admin =
        role === "ADMIN" ||
        (perms.data || []).some(
          (p) =>
            p.role === role && p.module_id === "tasks-admin" && p.is_enabled
        );
      setIsTasksAdmin(admin);
    } catch {
      setIsTasksAdmin(user?.role === "ADMIN");
    }
    try {
      const st = await axios.get(`${API}/tasks/statuses`);
      setStatuses(st.data || []);
    } catch (e) {
      toast.error(formatDetail(e.response?.data?.detail) || "Failed to load statuses");
    }
    try {
      const u = await axios.get(`${API}/tasks/people`);
      nextUsers.push(
        ...(u.data || []).map((p) => ({
          id: p.id,
          name: p.name,
          full_name: p.name,
          linked_staff_id: p.linked_staff_id,
        }))
      );
    } catch {
      if (user) {
        nextUsers.push({
          id: user.id,
          name: user.full_name || user.username,
          full_name: user.full_name || user.username,
        });
      }
    }
    setUsers(nextUsers);
    try {
      const p = await axios.get(`${API}/tasks/projects`);
      setProjects(p.data || []);
    } catch {
      setProjects([]);
    }
    try {
      const t = await axios.get(`${API}/tasks/checklist-templates`);
      setTemplates(t.data || []);
    } catch {
      setTemplates([]);
    }
    try {
      const team = await axios.get(`${API}/attendance/my-team`);
      const staffIds = new Set((team.data || []).map((s) => s.id));
      const reportIds = nextUsers
        .filter((u) => u.linked_staff_id && staffIds.has(u.linked_staff_id))
        .map((u) => u.id);
      setReportUserIds(reportIds);
    } catch {
      setReportUserIds([]);
    }
  }, [user]);

  const buildParams = useCallback(
    (extra = {}) => {
      const params = { scope, page_size: PAGE_SIZE, ...extra };
      if (filters.q) params.q = filters.q;
      if (filters.overdue) params.overdue = true;
      if (filters.due_from) params.due_from = filters.due_from;
      if (filters.due_to) params.due_to = filters.due_to;
      if (filters.status_id) params.status_id = filters.status_id;
      if (filters.status_not) params.status_not = filters.status_not;
      if (filters.assignee_id) params.assignee_id = filters.assignee_id;
      if (filters.priority) params.priority = filters.priority;
      if (filters.project_id) params.project_id = filters.project_id;
      return params;
    },
    [scope, filters]
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      if (view === "board") {
        const res = await axios.get(`${API}/tasks`, {
          params: { ...buildParams({ page: 1, page_size: 200 }), page: 1, page_size: 200 },
        });
        setBoardItems(res.data.items || []);
        setTotal(res.data.total || 0);
        setItems(res.data.items || []);
      } else {
        const res = await axios.get(`${API}/tasks`, {
          params: buildParams({ page: filters.page }),
        });
        setItems(res.data.items || []);
        setTotal(res.data.total || 0);
      }
    } catch (e) {
      toast.error(formatDetail(e.response?.data?.detail) || "Failed to load tasks");
      setItems([]);
      setBoardItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [view, buildParams, filters.page]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const activeChips = [];
  if (filters.overdue) activeChips.push({ key: "overdue", label: "Overdue" });
  if (filters.due_from || filters.due_to) {
    activeChips.push({
      key: "due",
      label: `Due ${filters.due_from || "…"} → ${filters.due_to || "…"}`,
    });
  }
  if (filters.status_id) {
    const s = statuses.find((x) => x.id === filters.status_id);
    activeChips.push({ key: "status_id", label: `Status: ${s?.name || "…"}` });
  }
  if (filters.status_not) {
    const s = statuses.find((x) => x.id === filters.status_not);
    activeChips.push({ key: "status_not", label: `Not: ${s?.name || "…"}` });
  }
  if (filters.assignee_id) {
    const u = users.find((x) => x.id === filters.assignee_id);
    activeChips.push({
      key: "assignee_id",
      label: `Assignee: ${u?.name || u?.full_name || u?.username || "…"}`,
    });
  }
  if (filters.priority) {
    activeChips.push({ key: "priority", label: filters.priority });
  }
  if (filters.project_id) {
    const p = projectsById[filters.project_id];
    activeChips.push({ key: "project_id", label: p?.name || "Project" });
  }

  const clearChip = (key) => {
    if (key === "due") updateFilters({ due_from: "", due_to: "" });
    else if (key === "overdue") updateFilters({ overdue: false });
    else updateFilters({ [key]: "" });
  };

  const openCreate = () => {
    setEditId(null);
    setFormOpen(true);
  };
  const openEdit = (task) => {
    setEditId(task.id);
    setFormOpen(true);
  };
  const openDetail = async (task) => {
    try {
      const res = await axios.get(`${API}/tasks/${task.id}`);
      setDetailTask(res.data);
    } catch {
      setDetailTask(task);
    }
  };

  const adminLike = isTasksAdmin || user?.role === "ADMIN";

  return (
    <div className="space-y-4 p-1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">
            {title}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Scope: {scope}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-gray-200 p-0.5 dark:border-gray-700">
            <Button
              type="button"
              size="sm"
              variant={view === "table" ? "default" : "ghost"}
              onClick={() => setViewMode("table")}
            >
              <List className="mr-1 h-4 w-4" />
              Table
            </Button>
            <Button
              type="button"
              size="sm"
              variant={view === "board" ? "default" : "ghost"}
              onClick={() => setViewMode("board")}
            >
              <LayoutGrid className="mr-1 h-4 w-4" />
              Board
            </Button>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={loadList}>
            <RefreshCcw className="mr-1 h-4 w-4" />
            Refresh
          </Button>
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="mr-1 h-4 w-4" />
            New Task
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-950">
        <div className="min-w-[12rem] flex-1 space-y-1">
          <Label className="text-xs">Search</Label>
          <div className="relative">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
            <Input
              className="pl-8"
              placeholder="Title or code"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") updateFilters({ q: qInput.trim() });
              }}
              onBlur={() => updateFilters({ q: qInput.trim() })}
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Due from</Label>
          <Input
            type="date"
            value={filters.due_from}
            onChange={(e) => updateFilters({ due_from: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Due to</Label>
          <Input
            type="date"
            value={filters.due_to}
            onChange={(e) => updateFilters({ due_to: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Status is</Label>
          <Select
            value={filters.status_id || "__any__"}
            onValueChange={(v) =>
              updateFilters({ status_id: v === "__any__" ? "" : v })
            }
          >
            <SelectTrigger className="w-[9rem]">
              <SelectValue placeholder="Any" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__any__">Any</SelectItem>
              {statuses.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Status is not</Label>
          <Select
            value={filters.status_not || "__any__"}
            onValueChange={(v) =>
              updateFilters({ status_not: v === "__any__" ? "" : v })
            }
          >
            <SelectTrigger className="w-[9rem]">
              <SelectValue placeholder="Any" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__any__">Any</SelectItem>
              {statuses.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Assignee</Label>
          <Select
            value={filters.assignee_id || "__any__"}
            onValueChange={(v) =>
              updateFilters({ assignee_id: v === "__any__" ? "" : v })
            }
          >
            <SelectTrigger className="w-[10rem]">
              <SelectValue placeholder="Any" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__any__">Any</SelectItem>
              {users.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name || u.full_name || u.username}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Priority</Label>
          <Select
            value={filters.priority || "__any__"}
            onValueChange={(v) =>
              updateFilters({ priority: v === "__any__" ? "" : v })
            }
          >
            <SelectTrigger className="w-[8rem]">
              <SelectValue placeholder="Any" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__any__">Any</SelectItem>
              {PRIORITY_OPTIONS.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Project</Label>
          <Select
            value={filters.project_id || "__any__"}
            onValueChange={(v) =>
              updateFilters({ project_id: v === "__any__" ? "" : v })
            }
          >
            <SelectTrigger className="w-[10rem]">
              <SelectValue placeholder="Any" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__any__">Any</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant={filters.overdue ? "default" : "outline"}
          size="sm"
          className="mb-0.5"
          onClick={() => updateFilters({ overdue: !filters.overdue })}
        >
          Overdue
        </Button>
      </div>

      {activeChips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {activeChips.map((c) => (
            <Badge key={c.key} variant="secondary" className="gap-1 pr-1">
              {c.label}
              <button
                type="button"
                className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                onClick={() => clearChip(c.key)}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQInput("");
              const cleared = { ...FILTER_DEFAULTS };
              writeFiltersToUrl(cleared);
              setFilters(cleared);
            }}
          >
            Clear filters
          </Button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-gray-400" />
        </div>
      ) : view === "board" ? (
        <TaskBoard
          items={boardItems}
          statuses={statuses}
          projectsById={projectsById}
          isTasksAdmin={adminLike}
          reportUserIds={reportUserIds}
          onChanged={loadList}
          onOpen={openDetail}
        />
      ) : (
        <TaskTable
          items={items}
          total={total}
          page={filters.page}
          pageSize={PAGE_SIZE}
          statuses={statuses}
          projectsById={projectsById}
          isTasksAdmin={adminLike}
          reportUserIds={reportUserIds}
          onPageChange={(p) => updateFilters({ page: p })}
          onChanged={loadList}
          onOpen={openDetail}
          onEdit={openEdit}
        />
      )}

      <TaskFormModal
        open={formOpen}
        onOpenChange={setFormOpen}
        taskId={editId}
        users={users}
        projects={projects}
        templates={templates}
        onSaved={() => loadList()}
      />

      {detailTask && (
        <TaskDetailPlaceholder
          task={detailTask}
          onClose={() => setDetailTask(null)}
        />
      )}
    </div>
  );
}
