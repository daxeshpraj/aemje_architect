const KEY = "show-hidden-projects";
export const HIDDEN_VIEW_EVENT = "aemje-show-hidden-changed";

function storedUser() {
  try {
    return JSON.parse(localStorage.getItem("user") || "null");
  } catch {
    return null;
  }
}

export function canManageHidden(user) {
  const current = user || storedUser();
  return !!(current && current.can_manage_hidden);
}

/** True only for a hide manager who turned the switch on in this tab. */
export function isShowHiddenOn() {
  if (!canManageHidden()) return false;
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setShowHidden(on) {
  try {
    if (on && canManageHidden()) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(HIDDEN_VIEW_EVENT));
}

export function clearShowHidden() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** Append ?show_hidden=1 so <img> requests can reveal hidden purchase photos. */
export function withShowHidden(url) {
  if (!url || !isShowHiddenOn()) return url;
  return url + (url.includes("?") ? "&" : "?") + "show_hidden=1";
}
