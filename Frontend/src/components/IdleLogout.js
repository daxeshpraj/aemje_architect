import { useEffect, useRef, useState } from "react";
import axios from "axios";
import {
  ACTIVITY_KEY,
  IDLE_TIMEOUT_MS,
  IDLE_WARN_MS,
  SESSION_CHANNEL,
  idleForMs,
  markActivity,
} from "@/lib/sessionTimeout";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const EVENTS = ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "wheel"];
const KEEP_ALIVE_KEY = "aemje-last-keepalive";
const KEEP_ALIVE_MS = 2 * 60 * 1000;

function lastKeepAlive() {
  try {
    return Number(localStorage.getItem(KEEP_ALIVE_KEY) || 0);
  } catch {
    return 0;
  }
}

function storeKeepAlive(at = Date.now()) {
  try {
    localStorage.setItem(KEEP_ALIVE_KEY, String(at));
  } catch {
    /* ignore */
  }
}

const IdleLogout = ({ onIdleLogout }) => {
  const [secondsLeft, setSecondsLeft] = useState(null);
  const lastWrite = useRef(0);
  const loggingOut = useRef(false);

  useEffect(() => {
    markActivity();
    let channel = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(SESSION_CHANNEL);
        channel.onmessage = (ev) => {
          if (ev?.data?.type === "activity" && ev.data.at) markActivity(ev.data.at);
        };
      }
    } catch {
      channel = null;
    }

    const logoutIfIdle = () => {
      if (idleForMs() < IDLE_TIMEOUT_MS) return false;
      if (!loggingOut.current) {
        loggingOut.current = true;
        onIdleLogout();
      }
      return true;
    };

    const showWarningFromClock = () => {
      const idle = idleForMs();
      if (idle >= IDLE_WARN_MS && idle < IDLE_TIMEOUT_MS) {
        setSecondsLeft(Math.max(1, Math.ceil((IDLE_TIMEOUT_MS - idle) / 1000)));
      } else if (idle < IDLE_WARN_MS) {
        setSecondsLeft(null);
      }
    };

    const note = () => {
      // Check the stored timestamp before treating this event as activity.
      if (logoutIfIdle()) return;
      const now = Date.now();
      if (now - lastWrite.current < 2000) return;
      lastWrite.current = now;
      markActivity(now);
      try {
        channel?.postMessage({ type: "activity", at: now });
      } catch {
        /* ignore */
      }
      // Keep the server session aligned with real activity. Timers never call this.
      if (document.visibilityState !== "visible") return;
      if (now - lastKeepAlive() <= KEEP_ALIVE_MS) return;
      storeKeepAlive(now);
      axios
        .get(`${BACKEND_URL}/api/auth/me`)
        .then(() => storeKeepAlive())
        .catch(() => {
          /* 401 interceptor handles an ended session */
        });
    };

    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      if (logoutIfIdle()) return;
      // Returning during the warning window must show the remaining time,
      // not reset the clock.
      if (idleForMs() >= IDLE_WARN_MS) {
        showWarningFromClock();
        return;
      }
      note();
    };

    const onFocus = () => {
      if (logoutIfIdle()) return;
      if (idleForMs() >= IDLE_WARN_MS) {
        showWarningFromClock();
        return;
      }
      note();
    };

    EVENTS.forEach((name) => window.addEventListener(name, note, { passive: true }));
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onFocus);

    const onStorage = (e) => {
      if (e.key === ACTIVITY_KEY && e.newValue) markActivity(Number(e.newValue));
    };
    window.addEventListener("storage", onStorage);

    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (logoutIfIdle()) return;
      showWarningFromClock();
    };
    // Compare timestamps on an interval; do not rely on the timer firing on time.
    const id = window.setInterval(tick, 1000);
    tick();

    return () => {
      window.clearInterval(id);
      EVENTS.forEach((name) => window.removeEventListener(name, note));
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
      try {
        channel?.close();
      } catch {
        /* ignore */
      }
    };
  }, [onIdleLogout]);

  const stay = async () => {
    markActivity();
    setSecondsLeft(null);
    try {
      await axios.get(`${BACKEND_URL}/api/auth/me`);
      storeKeepAlive();
    } catch {
      /* 401 interceptor handles an ended session */
    }
  };

  if (secondsLeft == null) return null;

  return (
    <div className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full p-6 space-y-4">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">
          You'll be logged out in {secondsLeft} seconds
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          You have been inactive. Stay logged in to continue.
        </p>
        <button
          type="button"
          onClick={stay}
          className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm"
        >
          Stay logged in
        </button>
      </div>
    </div>
  );
};

export default IdleLogout;
