import React, { useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Flag, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  API,
  PRIORITY_FLAG,
  PRIORITY_OPTIONS,
  canEditTask,
  checklistProgress,
  completeOrSendForChecking,
  formatAxiosError,
  formatIstDateTime,
  getStoredUser,
  initials,
  isOverdueTask,
  istLocalToUtcIso,
  istParts,
} from "./taskUtils";

export default function TaskTable({
  items,
  total,
  page,
  pageSize,
  statuses,
  projectsById,
  isTasksAdmin,
  reportUserIds,
  onPageChange,
  onChanged,
  onOpen,
  onEdit,
}) {
  const [user] = useState(() => getStoredUser());
  const [busyId, setBusyId] = useState(null);

  const patch = async (task, body) => {
    setBusyId(task.id);
    try {
      if (body.status_id) {
        const st = (statuses || []).find((s) => s.id === body.status_id);
        const toDone = !!(st && (st.is_done || st.automation === "COMPLETION"));
        if (toDone) {
          const result = await completeOrSendForChecking(task, {
            completionStatusId: body.status_id,
            isTasksAdmin,
          });
          if (result.kind === "error") {
            toast.error(formatAxiosError(result.error, "Update failed"));
            return;
          }
          toast.success(
            result.kind === "sent" ? "Sent for checking" : "Marked done"
          );
          onChanged?.();
          return;
        }
      }
      await axios.patch(`${API}/tasks/${task.id}`, body);
      toast.success("Updated");
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Update failed"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task) => {
    if (!window.confirm(`Delete ${task.code}?`)) return;
    setBusyId(task.id);
    try {
      await axios.delete(`${API}/tasks/${task.id}`);
      toast.success("Deleted");
      onChanged?.();
    } catch (e) {
      toast.error(formatAxiosError(e, "Delete failed"));
    } finally {
      setBusyId(null);
    }
  };

  const pages = Math.max(1, Math.ceil((total || 0) / (pageSize || 20)));

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Title</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Assignee</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>Priority</TableHead>
              <TableHead>Rank</TableHead>
              <TableHead>Reviewer</TableHead>
              <TableHead>Review</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {!items?.length ? (
              <TableRow>
                <TableCell colSpan={11} className="py-10 text-center text-gray-500">
                  No tasks found
                </TableCell>
              </TableRow>
            ) : (
              items.map((task) => {
                const editable = canEditTask(task, user, {
                  isTasksAdmin,
                  reportUserIds,
                });
                const overdue = isOverdueTask(task);
                const progress = checklistProgress(task);
                const dueParts = istParts(task.due_at);
                const projectName =
                  (task.project_id && projectsById?.[task.project_id]?.name) ||
                  "—";
                return (
                  <TableRow
                    key={task.id}
                    className="cursor-pointer"
                    onClick={() => onOpen?.(task)}
                  >
                    <TableCell className="font-mono text-xs">{task.code}</TableCell>
                    <TableCell>
                      <div className="font-medium text-gray-900 dark:text-gray-100">
                        {task.title}
                      </div>
                      {(progress?.total ?? 0) > 0 && (
                        <div className="text-xs text-gray-500">
                          Checklist {progress.done}/{progress.total}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[8rem] truncate text-sm">
                      {projectName}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Avatar className="h-7 w-7">
                          <AvatarFallback className="text-[10px]">
                            {initials(task.assignee_name)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="truncate text-sm">
                          {task.assignee_name || "—"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Select
                        value={task.status_id}
                        disabled={!editable || busyId === task.id}
                        onValueChange={(v) => patch(task, { status_id: v })}
                      >
                        <SelectTrigger className="h-8 w-[8.5rem]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(statuses || []).map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              <span className="flex items-center gap-2">
                                <span
                                  className="inline-block h-2 w-2 rounded-full"
                                  style={{ background: s.colour }}
                                />
                                {s.name}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Input
                        type="datetime-local"
                        className={`h-8 w-[11.5rem] text-xs ${
                          overdue ? "text-red-600 dark:text-red-400" : ""
                        }`}
                        disabled={!editable || busyId === task.id}
                        value={
                          dueParts.date
                            ? `${dueParts.date}T${dueParts.time || "00:00"}`
                            : ""
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          if (!v) {
                            patch(task, { due_at: null });
                            return;
                          }
                          const [d, t] = v.split("T");
                          patch(task, { due_at: istLocalToUtcIso(d, t) });
                        }}
                        title={formatIstDateTime(task.due_at)}
                      />
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Select
                        value={task.priority}
                        disabled={!editable || busyId === task.id}
                        onValueChange={(v) => patch(task, { priority: v })}
                      >
                        <SelectTrigger className="h-8 w-[8rem]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PRIORITY_OPTIONS.map((p) => (
                            <SelectItem key={p} value={p}>
                              <span
                                className={`inline-flex items-center gap-1 ${PRIORITY_FLAG[p]}`}
                              >
                                <Flag className="h-3.5 w-3.5" />
                                {p}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="text-sm">{task.rank}</TableCell>
                    <TableCell className="text-sm">
                      {task.reviewer_name || "—"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {task.review_status || "NONE"}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => onOpen?.(task)}>
                            Open
                          </DropdownMenuItem>
                          {editable && (
                            <DropdownMenuItem onClick={() => onEdit?.(task)}>
                              <Pencil className="mr-2 h-3.5 w-3.5" />
                              Edit
                            </DropdownMenuItem>
                          )}
                          {(isTasksAdmin ||
                            user?.role === "ADMIN" ||
                            task.created_by === user?.id) && (
                            <DropdownMenuItem
                              className="text-red-600"
                              onClick={() => handleDelete(task)}
                            >
                              <Trash2 className="mr-2 h-3.5 w-3.5" />
                              Delete
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center justify-between text-sm text-gray-600 dark:text-gray-400">
        <span>
          {total || 0} task{(total || 0) === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPageChange?.(page - 1)}
          >
            Prev
          </Button>
          <span>
            Page {page} / {pages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => onPageChange?.(page + 1)}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
