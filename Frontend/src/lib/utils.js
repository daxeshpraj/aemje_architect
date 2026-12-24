import { clsx } from "clsx";
import { twMerge } from "tailwind-merge"
import { withShowHidden } from "@/lib/hiddenProjects";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

/** Build a browser URL for a stored /uploads/... path. */
export function getFileUrl(storedUrl) {
  if (!storedUrl) return "";
  if (storedUrl.startsWith("/uploads/logos/")) {
    return `/api${storedUrl}`;
  }
  const token = localStorage.getItem("token");
  const qs = token ? `?token=${encodeURIComponent(token)}` : "";
  return withShowHidden(`/api${storedUrl}${qs}`);
}
