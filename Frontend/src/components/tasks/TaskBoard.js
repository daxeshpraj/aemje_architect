import React, { useMemo, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Flag } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  API,
  PRIORITY_FLAG,
  canEditTask,
  checklistProgress,
  completeOrSendForChecking,
  dueLabel,
  formatAxiosError,
  getStoredUser,
  initials,
  isOverdueTask,
} from "./taskUtils";

function TaskCard({ task, projectsById, dragging, disabled, onOpen }) {
  const overdue = isOverdueTask(task);
  const label = dueLabel(task.due_at);
  const progress = checklistProgress(task);
  const projectName =
    (task.project_id && projectsById?.[task.project_id]?.name) || null;

  return (
    <button
      type="button"
      onClick={() => onOpen?.(task)}
      className={`w-full rounded-md border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:border-gray-300 dark:border-gray-700 dark:bg-gray-900 dark:hover:border-gray-600 ${
        dragging ? "opacity-50" : ""
      } ${disabled ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"}`}
    >
      <div className="mb-1 flex items-start justify-between gap-2">
        <span className="font-mono text-[10px] text-gray-500">{task.code}</span>
        <Flag className={`h-3.5 w-3.5 shrink-0 ${PRIORITY_FLAG[task.priority] || ""}`} />
      </div>
      <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
        {task.title}
      </p>
      {projectName && (
        <p className="mt-1 truncate text-xs text-gray-500">{projectName}</p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Avatar className="h-6 w-6">
            <AvatarFallback className="text-[9px]">
              {initials(task.assignee_name)}
            </AvatarFallback>
          </Avatar>
          <span className="max-w-[6rem] truncate text-xs text-gray-600 dark:text-gray-400">
            {task.assignee_name || "—"}
          </span>
        </div>
        <div className="text-right text-[11px]">
          {(progress?.total ?? 0) > 0 && (
            <div className="text-gray-500">
              {progress.done}/{progress.total}
            </div>
          )}
          {label && (
            <div className={overdue ? "font-medium text-red-600 dark:text-red-400" : "text-gray-500"}>
              {label}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

function DraggableCard({ task, canDrag, projectsById, onOpen }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: task.id,
    data: { task },
    disabled: !canDrag,
  });
  return (
    <div ref={setNodeRef} {...(canDrag ? { ...listeners, ...attributes } : {})}>
      <TaskCard
        task={task}
        projectsById={projectsById}
        dragging={isDragging}
        disabled={!canDrag}
        onOpen={onOpen}
      />
    </div>
  );
}

function Column({ status, tasks, projectsById, canDragMap, onOpen }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.id });
  return (
    <div
      ref={setNodeRef}
      className={`flex w-72 shrink-0 flex-col rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-950/60 ${
        isOver ? "ring-2 ring-sky-400/60" : ""
      }`}
    >
      <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-2 dark:border-gray-800">
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ background: status.colour }}
        />
        <span className="flex-1 text-sm font-semibold text-gray-800 dark:text-gray-100">
          {status.name}
        </span>
        <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">
          {tasks.length}
        </span>
      </div>
      <div className="flex max-h-[calc(100vh-16rem)] flex-col gap-2 overflow-y-auto p-2">
        {tasks.map((task) => (
          <DraggableCard
            key={task.id}
            task={task}
            canDrag={!!canDragMap[task.id]}
            projectsById={projectsById}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  );
}

export default function TaskBoard({
  items,
  statuses,
  projectsById,
  isTasksAdmin,
  reportUserIds,
  onChanged,
  onOpen,
}) {
  const [user] = useState(() => getStoredUser());
  const [activeId, setActiveId] = useState(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const canDragMap = useMemo(() => {
    const map = {};
    for (const t of items || []) {
      map[t.id] = canEditTask(t, user, { isTasksAdmin, reportUserIds });
    }
    return map;
  }, [items, user, isTasksAdmin, reportUserIds]);

  const byStatus = useMemo(() => {
    const map = {};
    for (const s of statuses || []) map[s.id] = [];
    for (const t of items || []) {
      if (!map[t.status_id]) map[t.status_id] = [];
      map[t.status_id].push(t);
    }
    return map;
  }, [items, statuses]);

  const activeTask = (items || []).find((t) => t.id === activeId) || null;

  const onDragEnd = async (event) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over || !active) return;
    const task = active.data.current?.task;
    if (!task || !canDragMap[task.id]) return;

    const statusIds = new Set((statuses || []).map((s) => s.id));
    let newStatusId = null;
    if (statusIds.has(over.id)) {
      newStatusId = over.id;
    } else {
      const overTask = (items || []).find((t) => t.id === over.id);
      if (overTask) newStatusId = overTask.status_id;
    }
    if (!newStatusId || task.status_id === newStatusId) return;
    const target = (statuses || []).find((s) => s.id === newStatusId);
    const toDone = !!(target && (target.is_done || target.automation === "COMPLETION"));
    try {
      if (toDone) {
        const result = await completeOrSendForChecking(task, {
          completionStatusId: newStatusId,
          isTasksAdmin,
        });
        if (result.kind === "error") {
          toast.error(formatAxiosError(result.error, "Move failed"));
          return;
        }
        toast.success(
          result.kind === "sent" ? "Sent for checking" : "Marked done"
        );
      } else {
        await axios.patch(`${API}/tasks/${task.id}`, { status_id: newStatusId });
        toast.success("Status updated");
      }
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Move failed"));
    }
  };

  const ordered = [...(statuses || [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(e) => setActiveId(e.active.id)}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <div className="flex gap-3 overflow-x-auto pb-2">
        {ordered.map((status) => (
          <Column
            key={status.id}
            status={status}
            tasks={byStatus[status.id] || []}
            projectsById={projectsById}
            canDragMap={canDragMap}
            onOpen={onOpen}
          />
        ))}
      </div>
      <DragOverlay>
        {activeTask ? (
          <div className="w-72">
            <TaskCard task={activeTask} projectsById={projectsById} dragging />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
