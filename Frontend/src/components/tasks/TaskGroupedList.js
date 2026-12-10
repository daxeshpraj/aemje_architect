import React, { useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  PRIORITY_DOT,
  canEditTask,
  checklistProgress,
  completeOrSendForChecking,
  dueLabel,
  formatAxiosError,
  getStoredUser,
  groupTasksForList,
  initials,
  isOverdueTask,
  reviewBadgeInfo,
} from "./taskUtils";

const SECTION_META = [
  { key: "overdue", title: "Overdue", titleClass: "text-red-600 dark:text-red-400" },
  { key: "today", title: "Today", titleClass: "text-gray-900 dark:text-white" },
  { key: "week", title: "This week", titleClass: "text-gray-900 dark:text-white" },
  { key: "later", title: "Later", titleClass: "text-gray-900 dark:text-white" },
  { key: "done", title: "Done", titleClass: "text-gray-500", defaultCollapsed: true },
];

function TaskRow({
  task,
  completionStatusId,
  canTick,
  busy,
  onOpen,
  onToggleDone,
}) {
  const progress = checklistProgress(task);
  const badge = reviewBadgeInfo(task.review_status);
  const overdue = isOverdueTask(task);
  const done = !!(task.completed_at || task.status_is_done);
  const due = dueLabel(task.due_at);

  return (
    <div
      className={`flex items-center gap-3 border-b border-gray-100 px-2 py-3 last:border-0 dark:border-gray-800 sm:px-3 ${
        overdue && !done ? "bg-red-50/60 dark:bg-red-950/20" : ""
      }`}
    >
      <button
        type="button"
        disabled={!canTick || busy}
        aria-label={done ? "Mark not done" : "Mark done"}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 transition sm:h-9 sm:w-9 ${
          done
            ? "border-green-500 bg-green-500 text-white"
            : "border-gray-300 bg-white hover:border-green-500 dark:border-gray-600 dark:bg-gray-900"
        } disabled:opacity-40`}
        onClick={(e) => {
          e.stopPropagation();
          onToggleDone(task);
        }}
      >
        {done ? <Check className="h-5 w-5" /> : null}
      </button>

      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => onOpen?.(task)}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`text-base font-medium leading-snug sm:text-sm ${
              done ? "text-gray-400 line-through" : "text-gray-900 dark:text-gray-100"
            }`}
          >
            {task.title}
          </span>
          {badge && (
            <Badge className={`text-[10px] font-normal ${badge.className}`} variant="secondary">
              {badge.label}
            </Badge>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
          <span className="font-mono text-[10px] text-gray-400">{task.code}</span>
          {due && (
            <span className={overdue && !done ? "font-medium text-red-600" : ""}>
              {due}
            </span>
          )}
          {(progress?.total ?? 0) > 0 && (
            <span>
              Checklist {progress.done}/{progress.total}
            </span>
          )}
        </div>
      </button>

      <span
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
          PRIORITY_DOT[task.priority] || "bg-gray-300"
        }`}
        title={task.priority}
      />

      <Avatar className="h-9 w-9 shrink-0 sm:h-8 sm:w-8">
        <AvatarFallback className="text-[10px]">
          {initials(task.assignee_name)}
        </AvatarFallback>
      </Avatar>
    </div>
  );
}

export default function TaskGroupedList({
  items,
  statuses,
  isTasksAdmin,
  reportUserIds,
  onOpen,
  onChanged,
}) {
  const [user] = useState(() => getStoredUser());
  const [busyId, setBusyId] = useState(null);
  const [collapsed, setCollapsed] = useState(() => ({ done: true }));

  const completionStatus = useMemo(
    () => statuses.find((s) => s.automation === "COMPLETION"),
    [statuses]
  );
  const doingStatus = useMemo(
    () =>
      statuses.find((s) => s.name === "Doing" || s.name === "In-Progress") ||
      statuses.find((s) => s.automation === "NONE" && !s.is_done),
    [statuses]
  );

  const groups = useMemo(() => groupTasksForList(items), [items]);

  const toggleDone = async (task) => {
    if (!completionStatus) {
      toast.error("Done status is not set up yet");
      return;
    }
    const wasDone = !!(task.completed_at || task.status_is_done);
    const prevStatusId = task.status_id;
    setBusyId(task.id);
    try {
      const result = await completeOrSendForChecking(task, {
        completionStatusId: completionStatus.id,
        doingStatusId: doingStatus?.id || prevStatusId,
        isTasksAdmin,
        reopen: wasDone,
      });
      if (result.kind === "error") {
        toast.error(formatAxiosError(result.error, "Could not update task"));
        return;
      }
      onChanged?.();
      if (result.kind === "sent") {
        toast.success("Sent for checking");
      } else if (result.kind === "reopened") {
        toast.success("Moved back to Doing");
      } else {
        toast.success("Marked done", {
          action: {
            label: "Undo",
            onClick: async () => {
              const undo = await completeOrSendForChecking(task, {
                doingStatusId: prevStatusId || doingStatus?.id,
                reopen: true,
              });
              if (undo.kind === "error") {
                toast.error(formatAxiosError(undo.error, "Could not undo"));
                return;
              }
              onChanged?.();
              toast.success("Undone");
            },
          },
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const anyRows = SECTION_META.some((s) => (groups[s.key] || []).length > 0);
  if (!anyRows) {
    return (
      <p className="rounded-lg border border-dashed border-gray-200 p-8 text-center text-sm text-gray-500 dark:border-gray-700">
        No tasks here yet
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {SECTION_META.map((section) => {
        const rows = groups[section.key] || [];
        if (!rows.length) return null;
        const isCollapsed = !!collapsed[section.key];
        return (
          <section
            key={section.key}
            className="overflow-hidden rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950"
          >
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-3 text-left sm:py-2.5"
              onClick={() =>
                setCollapsed((prev) => ({
                  ...prev,
                  [section.key]: !prev[section.key],
                }))
              }
            >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4 text-gray-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-gray-400" />
              )}
              <h3 className={`text-sm font-semibold ${section.titleClass}`}>
                {section.title}
              </h3>
              <span className="text-xs text-gray-400">{rows.length}</span>
            </button>
            {!isCollapsed && (
              <div>
                {rows.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    completionStatusId={completionStatus?.id}
                    canTick={canEditTask(task, user, {
                      isTasksAdmin,
                      reportUserIds,
                    })}
                    busy={busyId === task.id}
                    onOpen={onOpen}
                    onToggleDone={toggleDone}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
