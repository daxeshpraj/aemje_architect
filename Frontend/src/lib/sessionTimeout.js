/** Idle logout. REACT_APP_SESSION_IDLE_MINUTES overrides the 10 minute default. */
function idleMinutes() {
  const parsed = Number(process.env.REACT_APP_SESSION_IDLE_MINUTES);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
}

export const IDLE_TIMEOUT_MS = idleMinutes() * 60 * 1000;
// Warn 60 seconds before logout. A 1 minute timeout warns at 30 seconds.
const WARN_LEAD_MS = IDLE_TIMEOUT_MS <= 60 * 1000 ? IDLE_TIMEOUT_MS / 2 : 60 * 1000;
export const IDLE_WARN_MS = IDLE_TIMEOUT_MS - WARN_LEAD_MS;

export const LOGIN_MESSAGE_KEY = "aemje-login-message";
export const ACTIVITY_KEY = "aemje-last-activity";
export const SESSION_CHANNEL = "aemje-session";

export const IDLE_LOGOUT_MESSAGE = "You were logged out after 10 minutes of inactivity.";
export const SESSION_ENDED_MESSAGE = "Your session has ended. Please log in again.";

export function backgroundConfig(extra = {}) {
  return { ...extra, headers: { ...(extra.headers || {}), "X-Background": "1" } };
}

export function readLoginMessage() {
  try {
    return sessionStorage.getItem(LOGIN_MESSAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function writeLoginMessage(message) {
  try {
    if (message) sessionStorage.setItem(LOGIN_MESSAGE_KEY, message);
    else sessionStorage.removeItem(LOGIN_MESSAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function clearLoginMessage() {
  writeLoginMessage("");
}

export function markActivity(at = Date.now()) {
  const stamp = Number(at) || Date.now();
  try {
    const prev = Number(localStorage.getItem(ACTIVITY_KEY) || 0);
    if (stamp >= prev) localStorage.setItem(ACTIVITY_KEY, String(stamp));
  } catch {
    /* ignore */
  }
}

export function lastActivity() {
  try {
    const stored = Number(localStorage.getItem(ACTIVITY_KEY) || 0);
    return stored > 0 ? stored : Date.now();
  } catch {
    return Date.now();
  }
}

/** Milliseconds since the shared last-activity timestamp. */
export function idleForMs(now = Date.now()) {
  return now - lastActivity();
}

export function clearClientSession() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  localStorage.removeItem("page-history");
  try {
    sessionStorage.removeItem("show-hidden-projects");
  } catch {
    /* ignore */
  }
}

export function broadcastSession(type, message) {
  try {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(SESSION_CHANNEL);
    ch.postMessage({ type, message });
    ch.close();
  } catch {
    /* ignore */
  }
}
