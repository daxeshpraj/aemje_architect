/** Shared in-app + desktop alert helpers (frontend only). */

export const NOTIF_REFRESH_EVENT = "aemje:notifications-refresh";

export const LS = {
  sound: "aemje_notif_sound",
  desktop: "aemje_notif_desktop",
  bannerDismissed: "aemje_notif_banner_dismissed",
  lastSeenId: "aemje_notif_last_seen_id",
  shownIds: "aemje_notif_shown_ids",
  leader: "aemje_notif_leader",
};

const TAB_ID =
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tab_${Date.now()}_${Math.random().toString(36).slice(2)}`;

const BASE_TITLE = "Aemje Architect";
let originalFaviconHref = null;
let faviconDotApplied = false;

export function refreshNotifications() {
  try {
    window.dispatchEvent(new CustomEvent(NOTIF_REFRESH_EVENT));
  } catch {
    /* ignore */
  }
}

export function readBool(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    if (v === null || v === undefined) return fallback;
    return v === "1" || v === "true";
  } catch {
    return fallback;
  }
}

export function writeBool(key, value) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function readString(key, fallback = "") {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeString(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function getShownIdSet() {
  try {
    const raw = localStorage.getItem(LS.shownIds);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.slice(-200) : []);
  } catch {
    return new Set();
  }
}

export function rememberShownIds(ids) {
  const set = getShownIdSet();
  ids.forEach((id) => set.add(id));
  try {
    localStorage.setItem(LS.shownIds, JSON.stringify([...set].slice(-200)));
  } catch {
    /* ignore */
  }
  if (ids.length) {
    writeString(LS.lastSeenId, ids[0]);
  }
}

/** Heartbeat leader so only one tab fires desktop + sound. */
export function claimAlertLeadership() {
  const now = Date.now();
  try {
    const raw = localStorage.getItem(LS.leader);
    const lock = raw ? JSON.parse(raw) : null;
    if (
      !lock ||
      !lock.id ||
      !lock.ts ||
      now - lock.ts > 4000 ||
      lock.id === TAB_ID
    ) {
      localStorage.setItem(LS.leader, JSON.stringify({ id: TAB_ID, ts: now }));
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function startLeaderHeartbeat() {
  const beat = () => {
    try {
      const raw = localStorage.getItem(LS.leader);
      const lock = raw ? JSON.parse(raw) : null;
      if (!lock || lock.id === TAB_ID || Date.now() - (lock.ts || 0) > 4000) {
        localStorage.setItem(
          LS.leader,
          JSON.stringify({ id: TAB_ID, ts: Date.now() })
        );
      }
    } catch {
      /* ignore */
    }
  };
  beat();
  return setInterval(beat, 2000);
}

export function isWaitingAlert(n) {
  const t = `${n?.title || ""} ${n?.body || ""}`.toLowerCase();
  return (
    t.includes("waiting for your check") ||
    t.includes("waiting for checking") ||
    t.includes("waiting for your approval") ||
    t.includes("waiting for approval") ||
    t.includes("sent for checking") ||
    (t.includes("waiting") && (t.includes("check") || t.includes("approval")))
  );
}

export function navigateForNotification(n, onNavigate) {
  if (n.link_type === "task") {
    try {
      const sp = new URLSearchParams(window.location.search);
      sp.set("task", n.link_id);
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}?${sp.toString()}${window.location.hash || ""}`
      );
    } catch {
      /* ignore */
    }
    onNavigate?.("tasks");
    return;
  }
  const title = `${n.title || ""}`.toLowerCase();
  if (
    (n.link_type === "leave" ||
      n.link_type === "wfh" ||
      n.link_type === "checkout") &&
    (title.includes("waiting") || title.includes("needs approval"))
  ) {
    onNavigate?.("attendance-approvals");
    return;
  }
  if (
    n.link_type === "leave" ||
    n.link_type === "wfh" ||
    n.link_type === "checkout"
  ) {
    onNavigate?.("my-attendance");
    return;
  }
  onNavigate?.("my-attendance");
}

export function playAlertSound() {
  if (!readBool(LS.sound, true)) return;
  try {
    const audio = new Audio(`${process.env.PUBLIC_URL || ""}/sounds/alert.wav`);
    audio.volume = 0.55;
    void audio.play().catch(() => {});
  } catch {
    /* ignore */
  }
}

export function updateDocumentTitle(unread) {
  try {
    document.title =
      unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${BASE_TITLE}` : BASE_TITLE;
  } catch {
    /* ignore */
  }
}

function ensureFaviconLink() {
  let link =
    document.querySelector("link[rel='icon']") ||
    document.querySelector("link[rel='shortcut icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  if (originalFaviconHref === null) {
    originalFaviconHref = link.href || `${process.env.PUBLIC_URL || ""}/logo.png`;
  }
  return link;
}

export function updateFaviconBadge(unread) {
  try {
    const link = ensureFaviconLink();
    if (unread <= 0) {
      if (faviconDotApplied && originalFaviconHref) {
        link.href = originalFaviconHref;
        faviconDotApplied = false;
      }
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, size, size);
        const r = 12;
        ctx.beginPath();
        ctx.arc(size - r - 2, r + 2, r, 0, Math.PI * 2);
        ctx.fillStyle = "#dc2626";
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 3;
        ctx.stroke();
        link.href = canvas.toDataURL("image/png");
        faviconDotApplied = true;
      } catch {
        /* ignore */
      }
    };
    img.onerror = () => {
      try {
        const size = 64;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = "#38bdf8";
        ctx.font = "bold 36px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("A", size / 2, size / 2 + 2);
        const r = 12;
        ctx.beginPath();
        ctx.arc(size - r - 2, r + 2, r, 0, Math.PI * 2);
        ctx.fillStyle = "#dc2626";
        ctx.fill();
        link.href = canvas.toDataURL("image/png");
        faviconDotApplied = true;
      } catch {
        /* ignore */
      }
    };
    img.src = originalFaviconHref || `${process.env.PUBLIC_URL || ""}/logo.png`;
  } catch {
    /* ignore */
  }
}

/** Sync shown notification ids across portal tabs. */
export function broadcastShownIds(ids) {
  if (!ids?.length) return;
  try {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("aemje-notifications");
    ch.postMessage({ type: "shown", ids });
    ch.close();
  } catch {
    /* ignore */
  }
}

export function listenShownIds(onIds) {
  if (typeof BroadcastChannel === "undefined") return () => {};
  try {
    const ch = new BroadcastChannel("aemje-notifications");
    ch.onmessage = (ev) => {
      if (ev?.data?.type === "shown" && Array.isArray(ev.data.ids)) {
        onIds(ev.data.ids);
      }
    };
    return () => {
      try {
        ch.close();
      } catch {
        /* ignore */
      }
    };
  } catch {
    return () => {};
  }
}

export function showDesktopNotification(n, { onClick } = {}) {
  if (!readBool(LS.desktop, true)) return null;
  if (typeof Notification === "undefined") return null;
  if (Notification.permission !== "granted") return null;
  try {
    const icon = `${window.location.origin}${process.env.PUBLIC_URL || ""}/logo.png`;
    const notif = new Notification(n.title || "New alert", {
      body: n.body || "",
      icon,
      tag: n.id,
      renotify: false,
      requireInteraction: isWaitingAlert(n),
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        /* ignore */
      }
      onClick?.(n);
      try {
        notif.close();
      } catch {
        /* ignore */
      }
    };
    return notif;
  } catch {
    return null;
  }
}
