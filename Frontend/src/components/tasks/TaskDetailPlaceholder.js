import React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatIstDateTime } from "./taskUtils";

/** Temporary side panel until the full detail step ships. */
export default function TaskDetailPlaceholder({ task, onClose }) {
  if (!task) return null;
  return (
    <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-gray-200 bg-white shadow-xl dark:border-gray-800 dark:bg-gray-950">
      <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-4 py-3 dark:border-gray-800">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
            {task.code}
          </p>
          <h2 className="truncate text-lg font-semibold text-gray-900 dark:text-white">
            {task.title}
          </h2>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm text-gray-700 dark:text-gray-300">
        <p className="rounded-md border border-dashed border-gray-300 bg-gray-50 p-3 text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400">
          Full task detail panel (activity, comments, review actions) comes in the next step.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <p className="text-xs text-gray-500">Status</p>
            <p className="font-medium">{task.status_name || "—"}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500">Priority</p>
            <p className="font-medium">{task.priority || "—"}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500">Assignee</p>
            <p className="font-medium">{task.assignee_name || "—"}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500">Due (IST)</p>
            <p className="font-medium">{formatIstDateTime(task.due_at)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
