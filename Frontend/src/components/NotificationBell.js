import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { Bell, CheckCheck, Loader2, Volume2, Monitor } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  LS,
  NOTIF_REFRESH_EVENT,
  claimAlertLeadership,
  getShownIdSet,
  broadcastShownIds,
  listenShownIds,
  navigateForNotification,
  playAlertSound,
  readBool,
  rememberShownIds,
  showDesktopNotification,
  startLeaderHeartbeat,
  updateDocumentTitle,
  updateFaviconBadge,
  writeBool,
} from "@/lib/notificationAlerts";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;
const POLL_MS = 20000;

function timeAgo(iso) {
  if (!iso) return "";
  const t = new Date(
    iso.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`
  );
  if (Number.isNaN(t.getTime())) return "";
  const sec = Math.round((Date.now() - t.getTime()) / 1000);
  if (sec < 60) return "Just now";
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} hr ago`;
  if (sec < 86400 * 7) return `${Math.floor(sec / 86400)} day ago`;
  return t.toLocaleDateString();
}

export default function NotificationBell({ onNavigate, collapsed }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [pulse, setPulse] = useState(false);
  const [soundOn, setSoundOn] = useState(() => readBool(LS.sound, true));
  const [desktopOn, setDesktopOn] = useState(() => readBool(LS.desktop, true));
  const [bannerDismissed, setBannerDismissed] = useState(() =>
    readBool(LS.bannerDismissed, false)
  );
  const [perm, setPerm] = useState(() =>
    typeof Notification !== "undefined" ? Notification.permission : "denied"
  );
  const rootRef = useRef(null);
  const unreadRef = useRef(0);
  const shownMemoryRef = useRef(new Set());
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  const markReadAndOpen = useCallback(async (n) => {
    try {
      if (!n.is_read) {
        await axios.post(`${API}/notifications/${n.id}/read`);
        setUnread((u) => {
          const next = Math.max(0, u - 1);
          unreadRef.current = next;
          updateDocumentTitle(next);
          updateFaviconBadge(next);
          return next;
        });
        setItems((prev) =>
          prev.map((x) =>
            x.id === n.id
              ? { ...x, is_read: true, read_at: new Date().toISOString() }
              : x
          )
        );
      }
    } catch {
      /* ignore */
    }
    setOpen(false);
    navigateForNotification(n, onNavigateRef.current);
  }, []);

  const announceNew = useCallback(
    async (prevCount, nextCount, background = false) => {
      if (nextCount <= prevCount) return;
      setPulse(true);
      window.setTimeout(() => setPulse(false), 1800);

      let fresh = [];
      try {
        const res = await axios.get(`${API}/notifications`, {
          params: { unread: 1, limit: 10 },
          ...(background ? { headers: { "X-Background": "1" } } : {}),
        });
        fresh = res.data.items || [];
      } catch {
        fresh = [];
      }

      const shown = getShownIdSet();
      shownMemoryRef.current.forEach((id) => shown.add(id));
      const newcomers = fresh
        .filter((n) => n?.id && !shown.has(n.id))
        .slice(0, 3);
      if (!newcomers.length) return;

      const newIds = newcomers.map((n) => n.id);
      newcomers.forEach((n) => {
        toast.message(`New alert: ${n.title || "Update"}`);
        shownMemoryRef.current.add(n.id);
      });
      rememberShownIds(newIds);
      broadcastShownIds(newIds);

      if (!claimAlertLeadership()) return;

      if (soundOn) playAlertSound();

      if (desktopOn && typeof Notification !== "undefined") {
        if (Notification.permission === "granted") {
          newcomers.forEach((n) => {
            showDesktopNotification(n, {
              onClick: (clicked) => {
                void markReadAndOpen({ ...clicked, is_read: false });
              },
            });
          });
        }
      }
    },
    [desktopOn, markReadAndOpen, soundOn]
  );

  const loadCount = useCallback(
    async ({ announce = true, background = false } = {}) => {
      try {
        const res = await axios.get(
          `${API}/notifications/count`,
          background ? { headers: { "X-Background": "1" } } : undefined
        );
        const next = res.data.unread || 0;
        const prev = unreadRef.current;
        unreadRef.current = next;
        setUnread(next);
        updateDocumentTitle(next);
        updateFaviconBadge(next);
        if (announce) await announceNew(prev, next, background);
      } catch {
        /* ignore */
      }
    },
    [announceNew]
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API}/notifications`, {
        params: { limit: 25 },
      });
      setItems(res.data.items || []);
      const next = res.data.unread_count ?? unreadRef.current;
      unreadRef.current = next;
      setUnread(next);
      updateDocumentTitle(next);
      updateFaviconBadge(next);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadCount({ announce: false });
      // Seed last-seen so existing unread don't all fire as "new" on first poll
      try {
        const res = await axios.get(`${API}/notifications`, {
          params: { unread: 1, limit: 50 },
        });
        if (cancelled) return;
        const ids = (res.data.items || []).map((n) => n.id).filter(Boolean);
        ids.forEach((id) => shownMemoryRef.current.add(id));
        rememberShownIds(ids);
      } catch {
        /* ignore */
      }
    })();
    const hb = startLeaderHeartbeat();
    const stopListen = listenShownIds((ids) => {
      ids.forEach((id) => shownMemoryRef.current.add(id));
      rememberShownIds(ids);
    });
    return () => {
      cancelled = true;
      clearInterval(hb);
      stopListen();
    };
  }, [loadCount]);

  // Poll every 20s always (visible or hidden) so desktop alerts can still fire
  useEffect(() => {
    const id = setInterval(() => {
      void loadCount({ announce: true, background: true });
    }, POLL_MS);
    const onFocus = () => {
      void loadCount({ announce: true });
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void loadCount({ announce: true });
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    const onRefresh = () => {
      void loadCount({ announce: true });
    };
    window.addEventListener(NOTIF_REFRESH_EVENT, onRefresh);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(NOTIF_REFRESH_EVENT, onRefresh);
    };
  }, [loadCount]);

  useEffect(() => {
    if (!open) return;
    loadList();
    const onDoc = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open, loadList]);

  const markAll = async () => {
    try {
      await axios.post(`${API}/notifications/read-all`);
      unreadRef.current = 0;
      setUnread(0);
      updateDocumentTitle(0);
      updateFaviconBadge(0);
      setItems((prev) =>
        prev.map((x) => ({
          ...x,
          is_read: true,
          read_at: x.read_at || new Date().toISOString(),
        }))
      );
    } catch {
      /* ignore */
    }
  };

  const enableDesktop = async () => {
    if (typeof Notification === "undefined") {
      toast.error("Desktop alerts are not supported in this browser");
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPerm(result);
      if (result === "granted") {
        writeBool(LS.desktop, true);
        setDesktopOn(true);
        toast.success("Desktop alerts enabled");
      } else if (result === "denied") {
        toast.error("Permission denied — enable it in browser settings");
      }
    } catch {
      toast.error("Could not request notification permission");
    }
  };

  const dismissBanner = () => {
    writeBool(LS.bannerDismissed, true);
    setBannerDismissed(true);
  };

  const toggleSound = () => {
    const next = !soundOn;
    writeBool(LS.sound, next);
    setSoundOn(next);
  };

  const toggleDesktop = () => {
    const next = !desktopOn;
    writeBool(LS.desktop, next);
    setDesktopOn(next);
    if (next && perm === "default" && typeof Notification !== "undefined") {
      void enableDesktop();
    }
  };

  const showBanner =
    !bannerDismissed &&
    desktopOn &&
    typeof Notification !== "undefined" &&
    perm === "default";

  return (
    <div className="relative" ref={rootRef}>
      {showBanner && (
        <div className="absolute bottom-full left-0 z-[60] mb-2 w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-amber-200 bg-amber-50 p-3 shadow-lg dark:border-amber-800 dark:bg-amber-950/90 sm:left-full sm:bottom-0 sm:mb-0 sm:ml-2">
          <p className="text-xs text-amber-950 dark:text-amber-100">
            Turn on desktop alerts so you don&apos;t miss tasks and approvals
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs"
              onClick={() => void enableDesktop()}
            >
              Enable
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={dismissBanner}
            >
              Not now
            </Button>
          </div>
        </div>
      )}

      <button
        type="button"
        title="Notifications"
        onClick={() => setOpen((v) => !v)}
        className={`relative flex w-full items-center ${
          collapsed ? "justify-center" : "space-x-3"
        } rounded-lg px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800 ${
          pulse ? "ring-2 ring-red-500 ring-offset-1 animate-pulse" : ""
        }`}
        data-testid="notification-bell"
      >
        <Bell
          className={`h-5 w-5 shrink-0 ${
            pulse ? "text-red-600" : "text-gray-500"
          }`}
        />
        {!collapsed && <span>Alerts</span>}
        {unread > 0 && (
          <span className="absolute right-2 top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900 sm:left-full sm:bottom-0 sm:mb-0 sm:ml-2">
          <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2 dark:border-gray-700">
            <p className="text-sm font-semibold text-gray-900 dark:text-white">
              Alerts
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={markAll}
              disabled={!unread}
            >
              <CheckCheck className="mr-1 h-3.5 w-3.5" />
              Mark all read
            </Button>
          </div>

          <div className="flex items-center gap-3 border-b border-gray-100 px-3 py-2 text-xs dark:border-gray-800">
            <button
              type="button"
              onClick={toggleSound}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-1 ${
                soundOn
                  ? "bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
                  : "text-gray-500"
              }`}
              title="Sound"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Sound {soundOn ? "on" : "off"}
            </button>
            <button
              type="button"
              onClick={toggleDesktop}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-1 ${
                desktopOn
                  ? "bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
                  : "text-gray-500"
              }`}
              title="Desktop alerts"
            >
              <Monitor className="h-3.5 w-3.5" />
              Desktop {desktopOn ? "on" : "off"}
            </button>
          </div>

          {perm === "denied" && desktopOn && (
            <p className="border-b border-amber-100 bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
              Desktop alerts are blocked. In your browser settings, allow
              notifications for this site, then reload.
            </p>
          )}

          <div className="max-h-80 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
              </div>
            ) : !items.length ? (
              <p className="p-4 text-center text-sm text-gray-500">
                No alerts yet
              </p>
            ) : (
              <ul>
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => void markReadAndOpen(n)}
                      className={`flex w-full flex-col gap-0.5 border-b border-gray-100 px-3 py-2.5 text-left last:border-0 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800/60 ${
                        n.is_read
                          ? "opacity-70"
                          : "bg-sky-50/50 dark:bg-sky-950/20"
                      }`}
                    >
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {n.title}
                      </span>
                      <span className="line-clamp-2 text-xs text-gray-600 dark:text-gray-400">
                        {n.body}
                      </span>
                      <span className="text-[10px] text-gray-400">
                        {timeAgo(n.created_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
