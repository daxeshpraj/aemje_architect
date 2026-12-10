import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  Filter,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import TaskBoard from "./TaskBoard";
import TaskFormModal from "./TaskFormModal";
import TaskDetail from "./TaskDetail";
import TaskGroupedList from "./TaskGroupedList";
import { refreshNotifications } from "@/lib/notificationAlerts";
import {
  API,
  SIMPLE_PRIORITIES,
  fetchTasksLookups,
  asListTask,
  formatAxiosError,
  getStoredUser,
  istLocalToUtcIso,
  readFiltersFromUrl,
  readTaskCodeFromUrl,
  readViewMode,
  setTaskCodeInUrl,
  todayIstYmd,
  writeFiltersToUrl,
  writeViewMode,
} from "./taskUtils";

const FILTER_DEFAULTS = {
  q: "",
  overdue: false,
  due_from: "",
  due_to: "",
  status_id: "",
  assignee_id: "",
  priority: "",
  project_id: "",
};

function readTabFromUrl() {
  try {
    return new URLSearchParams(window.location.search).get("tab") || "my";
  } catch {
    return "my";
  }
}

function writeTabToUrl(tab) {
  try {
    const sp = new URLSearchParams(window.location.search);
    if (tab && tab !== "my") sp.set("tab", tab);
    else sp.delete("tab");
    const qs = sp.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash || ""}`
    );
  } catch {
    /* ignore */
  }
}

export default function TasksPage() {
  const [user] = useState(() => getStoredUser());
  const [tab, setTab] = useState(() => readTabFromUrl());
  const [view, setView] = useState(() => readViewMode());
  const [filters, setFilters] = useState(() => ({
    ...FILTER_DEFAULTS,
    ...readFiltersFromUrl(),
  }));
  const [qInput, setQInput] = useState(() => readFiltersFromUrl().q || "");
  const [filterOpen, setFilterOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statuses, setStatuses] = useState([]);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [reportUserIds, setReportUserIds] = useState([]);
  const [isTasksAdmin, setIsTasksAdmin] = useState(user?.role === "ADMIN");
  const [hasTeam, setHasTeam] = useState(!!user?.has_direct_reports);

  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [detailCode, setDetailCode] = useState("");
  const deepLinkTried = React.useRef(false);

  const scope = tab === "created" ? "created" : tab === "reviews" ? "reviews" : tab === "team" ? "team" : tab === "all" ? "all" : "my";

  const tabs = useMemo(() => {
    const list = [
      { id: "my", label: "My tasks" },
      { id: "created", label: "Assigned by me" },
      { id: "reviews", label: "To check" },
    ];
    if (hasTeam) list.push({ id: "team", label: "My team" });
    if (isTasksAdmin || user?.role === "ADMIN") list.push({ id: "all", label: "All" });
    return list;
  }, [hasTeam, isTasksAdmin, user?.role]);

  const updateFilters = useCallback((patch) => {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      writeFiltersToUrl(next);
      return next;
    });
  }, []);

  const selectTab = (id) => {
    setTab(id);
    writeTabToUrl(id);
  };

  const setViewMode = (mode) => {
    setView(mode);
    writeViewMode(mode);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meta = await fetchTasksLookups();
        if (cancelled) return;
        setIsTasksAdmin(meta.isTasksAdmin);
        setStatuses(meta.statuses);
        setUsers(meta.users);
        setProjects(meta.projects);
        setTemplates(meta.templates);
        setReportUserIds(meta.reportUserIds);
        setHasTeam(!!user?.has_direct_reports || meta.reportUserIds.length > 0);
      } catch (e) {
        if (!cancelled) toast.error(formatAxiosError(e, "Could not load task setup"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.has_direct_reports]);

  // Drop onto a valid tab if current one is hidden
  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) selectTab("my");
  }, [tabs, tab]);

  const loadList = useCallback(async () => {
    setLoading(true);
    const params = {
      scope,
      page: 1,
      page_size: 200,
      sort: "due_at",
    };
    if (filters.q) params.q = filters.q;
    if (filters.overdue) params.overdue = true;
    if (filters.due_from) params.due_from = filters.due_from;
    if (filters.due_to) params.due_to = filters.due_to;
    if (filters.status_id) params.status_id = filters.status_id;
    if (filters.assignee_id) params.assignee_id = filters.assignee_id;
    if (filters.priority) params.priority = filters.priority;
    if (filters.project_id) params.project_id = filters.project_id;
    try {
      const res = await axios.get(`${API}/tasks`, { params });
      setItems(res.data.items || []);
    } catch (e) {
      toast.error(formatAxiosError(e, "Could not load tasks"));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [
    scope,
    filters.q,
    filters.overdue,
    filters.due_from,
    filters.due_to,
    filters.status_id,
    filters.assignee_id,
    filters.priority,
    filters.project_id,
  ]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const params = {
        scope,
        page: 1,
        page_size: 200,
        sort: "due_at",
      };
      if (filters.q) params.q = filters.q;
      if (filters.overdue) params.overdue = true;
      if (filters.due_from) params.due_from = filters.due_from;
      if (filters.due_to) params.due_to = filters.due_to;
      if (filters.status_id) params.status_id = filters.status_id;
      if (filters.assignee_id) params.assignee_id = filters.assignee_id;
      if (filters.priority) params.priority = filters.priority;
      if (filters.project_id) params.project_id = filters.project_id;
      try {
        const res = await axios.get(`${API}/tasks`, { params });
        if (!cancelled) setItems(res.data.items || []);
      } catch (e) {
        if (!cancelled) {
          toast.error(formatAxiosError(e, "Could not load tasks"));
          setItems([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    scope,
    filters.q,
    filters.overdue,
    filters.due_from,
    filters.due_to,
    filters.status_id,
    filters.assignee_id,
    filters.priority,
    filters.project_id,
  ]);

  const openDetail = useCallback((task) => {
    if (!task?.id) return;
    setDetailId(task.id);
    setDetailCode(task.code || "");
    if (task.code) setTaskCodeInUrl(task.code);
  }, []);

  const closeDetail = useCallback(() => {
    setDetailId(null);
    setDetailCode("");
    setTaskCodeInUrl("");
  }, []);

  useEffect(() => {
    if (deepLinkTried.current) return;
    const ref = readTaskCodeFromUrl();
    if (!ref) return;
    deepLinkTried.current = true;
    let cancelled = false;
    (async () => {
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
      if (isUuid) {
        if (!cancelled) {
          setDetailId(ref);
          setDetailCode("");
        }
        return;
      }
      try {
        // Search across my + created so shared links still open
        const res = await axios.get(`${API}/tasks`, {
          params: { scope: "my", q: ref, page_size: 50 },
        });
        let items = res.data.items || [];
        let hit = items.find((i) => String(i.code).toUpperCase() === ref.toUpperCase());
        if (!hit) {
          const res2 = await axios.get(`${API}/tasks`, {
            params: { scope: "created", q: ref, page_size: 50 },
          });
          items = res2.data.items || [];
          hit = items.find((i) => String(i.code).toUpperCase() === ref.toUpperCase());
        }
        if (!hit && (isTasksAdmin || user?.role === "ADMIN")) {
          const res3 = await axios.get(`${API}/tasks`, {
            params: { scope: "all", q: ref, page_size: 50 },
          });
          hit = (res3.data.items || []).find(
            (i) => String(i.code).toUpperCase() === ref.toUpperCase()
          );
        }
        if (hit && !cancelled) {
          setDetailId(hit.id);
          setDetailCode(hit.code || ref);
        } else if (!cancelled) {
          toast.error(`Task ${ref} was not found`);
        }
      } catch (e) {
        if (!cancelled) toast.error(formatAxiosError(e, "Could not open task"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isTasksAdmin, user?.role]);

  const people = useMemo(
    () =>
      (users || []).map((u) => ({
        id: u.id,
        name: u.name || u.full_name || u.username || u.id,
        linked_staff_id: u.linked_staff_id,
      })),
    [users]
  );

  const projectsById = useMemo(() => {
    const map = {};
    for (const p of projects) map[p.id] = p;
    return map;
  }, [projects]);

  const adminLike = isTasksAdmin || user?.role === "ADMIN";

  const activeFilterCount = [
    filters.overdue,
    filters.due_from || filters.due_to,
    filters.status_id,
    filters.assignee_id,
    filters.priority,
    filters.project_id,
  ].filter(Boolean).length;

  const quickAdd = async () => {
    const title = quickTitle.trim();
    if (!title || !user?.id) return;
    setQuickBusy(true);
    try {
      const due = istLocalToUtcIso(todayIstYmd(), "18:00");
      const res = await axios.post(`${API}/tasks`, {
        title,
        assignee_id: user.id,
        due_at: due,
        priority: "MEDIUM",
      });
      setQuickTitle("");
      toast.success("Task added");
      refreshNotifications();
      const row = asListTask(res.data, {
        assignee_name: user.full_name || user.username || "Me",
        created_by_name: user.full_name || user.username || "Me",
        checklist_total: 0,
        checklist_done: 0,
        overdue: false,
        status_is_done: false,
      });
      setItems((prev) => [row, ...prev.filter((t) => t.id !== row.id)]);
      loadList();
    } catch (e) {
      toast.error(formatAxiosError(e, "Could not add task"));
    } finally {
      setQuickBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="tasks-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">Tasks</h1>
          <p className="text-sm text-gray-500">What needs doing</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-md border border-gray-200 dark:border-gray-700">
            <Button
              type="button"
              variant={view === "list" ? "secondary" : "ghost"}
              size="sm"
              className="rounded-r-none"
              onClick={() => setViewMode("list")}
            >
              <List className="mr-1 h-4 w-4" />
              List
            </Button>
            <Button
              type="button"
              variant={view === "board" ? "secondary" : "ghost"}
              size="sm"
              className="rounded-l-none"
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
          <Button
            type="button"
            size="sm"
            className="min-h-10 px-4"
            onClick={() => {
              setEditId(null);
              setFormOpen(true);
            }}
          >
            <Plus className="mr-1 h-4 w-4" />
            New task
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => selectTab(t.id)}
            className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium transition ${
              tab === t.id
                ? "bg-gray-900 text-white dark:bg-white dark:text-gray-900"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Quick add — My tasks only */}
      {tab === "my" && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            quickAdd();
          }}
        >
          <Input
            className="min-h-11 text-base sm:text-sm"
            placeholder="Add a task for today… (press Enter)"
            value={quickTitle}
            disabled={quickBusy}
            onChange={(e) => setQuickTitle(e.target.value)}
          />
          <Button
            type="submit"
            className="min-h-11 shrink-0"
            disabled={quickBusy || !quickTitle.trim()}
          >
            {quickBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add"}
          </Button>
        </form>
      )}

      {/* Search + Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            className="min-h-11 pl-9 text-base sm:text-sm"
            placeholder="Search tasks…"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") updateFilters({ q: qInput.trim() });
            }}
            onBlur={() => {
              if (qInput.trim() !== (filters.q || "")) {
                updateFilters({ q: qInput.trim() });
              }
            }}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => setFilterOpen((v) => !v)}
        >
          <Filter className="mr-1 h-4 w-4" />
          Filter
          {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
        </Button>
      </div>

      {filterOpen && (
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs">Status</Label>
            <Select
              value={filters.status_id || "__any__"}
              onValueChange={(v) =>
                updateFilters({ status_id: v === "__any__" ? "" : v })
              }
            >
              <SelectTrigger className="min-h-11">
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
            <Label className="text-xs">Assigned to</Label>
            <Select
              value={filters.assignee_id || "__any__"}
              onValueChange={(v) =>
                updateFilters({ assignee_id: v === "__any__" ? "" : v })
              }
            >
              <SelectTrigger className="min-h-11">
                <SelectValue placeholder="Anyone" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__any__">Anyone</SelectItem>
                {people.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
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
              <SelectTrigger className="min-h-11">
                <SelectValue placeholder="Any" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__any__">Any</SelectItem>
                {SIMPLE_PRIORITIES.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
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
              <SelectTrigger className="min-h-11">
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
          <div className="space-y-1">
            <Label className="text-xs">Due from</Label>
            <Input
              type="date"
              className="min-h-11"
              value={filters.due_from || ""}
              onChange={(e) => updateFilters({ due_from: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Due to</Label>
            <Input
              type="date"
              className="min-h-11"
              value={filters.due_to || ""}
              onChange={(e) => updateFilters({ due_to: e.target.value })}
            />
          </div>
          <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
            <Button
              type="button"
              variant={filters.overdue ? "default" : "outline"}
              className="min-h-11"
              onClick={() => updateFilters({ overdue: !filters.overdue })}
            >
              Overdue only
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => {
                setQInput("");
                setFilters({ ...FILTER_DEFAULTS });
                writeFiltersToUrl({ ...FILTER_DEFAULTS });
              }}
            >
              <X className="mr-1 h-4 w-4" />
              Clear filters
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
        </div>
      ) : view === "board" ? (
        <TaskBoard
          items={items}
          statuses={statuses}
          projectsById={projectsById}
          isTasksAdmin={adminLike}
          reportUserIds={reportUserIds}
          onChanged={loadList}
          onOpen={openDetail}
        />
      ) : (
        <TaskGroupedList
          items={items}
          statuses={statuses}
          isTasksAdmin={adminLike}
          reportUserIds={reportUserIds}
          onOpen={openDetail}
          onChanged={loadList}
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

      {detailId && (
        <TaskDetail
          taskId={detailId}
          taskCode={detailCode}
          statuses={statuses}
          people={people}
          projects={projects}
          templates={templates}
          isTasksAdmin={adminLike}
          reportUserIds={reportUserIds}
          onClose={closeDetail}
          onChanged={loadList}
        />
      )}
    </div>
  );
}
