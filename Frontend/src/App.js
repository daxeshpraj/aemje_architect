import { useState, useEffect, useMemo } from "react";
import axios from "axios";
import "@/App.css";
import Dashboard from "@/components/Dashboard";
import Projects from "@/components/Projects";
import Vendors from "@/components/Vendors";
import VendorPayments from "@/components/VendorPayments";
import CustomerPayments from "@/components/CustomerPayments";
import GeneralExpenses from "@/components/GeneralExpenses";
import ServiceExpenses from "@/components/ServiceExpenses";
import Reports from "@/components/Reports";
import Staff from "@/components/Staff";
import StaffAccounts from "@/components/StaffAccounts";
import PersonalLoans from "@/components/PersonalLoans";
import Billing from "@/components/Billing";
import Login from "@/components/Login";
import UserManagement from "@/components/UserManagement";
import MasterSettings from "@/components/MasterSettings";
import StaffTransactions from "@/components/StaffTransactions";
import LooseExpenses from "@/components/LooseExpenses";
import PurchaseTracking from "@/components/PurchaseTracking";
import RoleManagement from "@/components/RoleManagement";
import Inquiries from "@/components/Inquiries";
import PartnerProfitSharing from "@/components/PartnerProfitSharing";
import DatabaseBackup from "@/components/DatabaseBackup";
import GlobalSearch from "@/components/GlobalSearch";
import {
  MyAttendance,
  Approvals,
  AttendanceReports,
  LiveTracker,
  WorkplaceSettings,
} from "@/components/attendance";
import { Tasks, TaskSettings } from "@/components/tasks";
import { Toaster } from "@/components/ui/sonner";
import {
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  Briefcase,
  Users,
  Wallet,
  FileText,
  UserCog,
  HandCoins,
  Menu,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Shield,
  ShieldCheck,
  CreditCard,
  ReceiptText,
  Settings,
  UserCheck,
  MessageSquare,
  Database,
  Search,
  Clock,
  ListTodo,
} from "lucide-react";
import NotificationBell from "@/components/NotificationBell";
import HiddenProjectsLog from "@/components/HiddenProjectsLog";
import IdleLogout from "@/components/IdleLogout";
import ActiveSessions from "@/components/ActiveSessions";
import {
  IDLE_LOGOUT_MESSAGE,
  SESSION_CHANNEL,
  SESSION_ENDED_MESSAGE,
  broadcastSession,
  clearClientSession,
  markActivity,
  writeLoginMessage,
} from "@/lib/sessionTimeout";
import { Switch } from "@/components/ui/switch";
import {
  canManageHidden,
  clearShowHidden,
  isShowHiddenOn,
  setShowHidden,
} from "@/lib/hiddenProjects";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;

// Page id → RoleManagement module id (must match PageWrapper gates).
const PAGE_GATE = {
  dashboard: "dashboard",
  projects: "projects",
  billing: "projects",
  inquiries: "inquiries",
  "customer-payments": "customer-payments",
  vendors: "vendors",
  "vendor-payments": "vendor-payments",
  "loose-expenses": "vendors-menu",
  employees: "staff-menu",
  "staff-advances": "staff-menu",
  "staff-cash": "staff-menu",
  "staff-accounts": "staff-menu",
  "partner-master": "partner-menu",
  "partner-ledger": "partner-menu",
  "partner-profit-sharing": "partner-menu",
  "my-attendance": "attendance",
  "team-approvals": "attendance",
  "attendance-live": "attendance-admin",
  "attendance-approvals": "attendance-admin",
  "attendance-reports": "attendance-admin",
  "workplace-settings": "attendance-admin",
  tasks: "tasks",
  "my-tasks": "tasks", // legacy page-history ids
  "team-tasks": "tasks",
  "my-reviews": "tasks",
  "all-tasks": "tasks-admin",
  "task-settings": "tasks-admin",
  "personal-loans": "personal-loans",
  "general-expenses": "general-expenses",
  "service-expenses": "service-expenses",
  reports: "reports",
  "user-management": "user-management",
  "role-management": "role-management",
  "master-settings": "master-settings",
  "database-backup": "database-backup",
};

// Configure axios to send the token with every request
axios.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (isShowHiddenOn()) {
      config.headers["X-Show-Hidden"] = "1";
    } else if (config.headers) {
      delete config.headers["X-Show-Hidden"];
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

let endingSession = false;

function endSessionAndReload(message) {
  if (endingSession) return;
  endingSession = true;
  clearClientSession();
  clearShowHidden();
  writeLoginMessage(message);
  window.location.href = "/";
}

axios.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const url = String(error.config?.url || "");
    const isLogin = url.includes("/auth/login");
    if (status === 401 && !isLogin && localStorage.getItem("token")) {
      endSessionAndReload(SESSION_ENDED_MESSAGE);
    }
    return Promise.reject(error);
  }
);


// --- Sub-components moved outside to prevent unmounting on every render ---

const PageWrapper = ({ id, currentPage, children, allowed = true }) => {
  if (!allowed && currentPage === id) {
    return <div className="p-8 text-center text-gray-500">Access Denied</div>;
  }
  return currentPage === id ? <div className="animate-in fade-in duration-300">{children}</div> : null;
};

const Sidebar = ({
  mobile = false,
  isCollapsed,
  collapsed,
  setCollapsed,
  setHovering,
  darkMode,
  setDarkMode,
  currentPage,
  handleMenuClick,
  handleLogout,
  toggleGroup,
  expandedGroups,
  menuItems,
  onNavigate,
  canManageHiddenProjects,
  showHidden,
  onShowHiddenChange,
}) => (
  <aside
    onMouseEnter={() => !mobile && setHovering(true)}
    onMouseLeave={() => !mobile && setHovering(false)}
    className={`${mobile ? "w-64" : isCollapsed ? "w-20" : "w-64"} bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 flex flex-col h-full transition-all duration-300 ease-in-out z-40`}
  >
    {/* Logo */}
    <div className="px-3 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center space-x-3 h-[73px]">
      <img
        src="/logo.png"
        alt="aemje architect"
        className="h-10 w-10 object-contain flex-shrink-0"
      />
      {(!isCollapsed || mobile) && (
        <div className="min-w-0">
          <h1 className="text-base font-bold text-gray-900 dark:text-white truncate">aemje architect</h1>
          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">Business Management</p>
        </div>
      )}
    </div>

    {/* Navigation */}
    <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
      {menuItems.map((item) => {
        const Icon = item.icon;

        if (item.type === "single") {
          const active = currentPage === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleMenuClick(item.id)}
              title={isCollapsed ? item.label : ""}
              className={`w-full flex items-center ${isCollapsed ? "justify-center" : "space-x-3"} px-3 py-2.5 rounded-lg text-sm font-medium text-left transition-colors ${active
                ? "bg-slate-50 dark:bg-slate-900/30 text-slate-950 dark:text-slate-500"
                : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                }`}
              data-testid={`nav-${item.id}`}
            >
              <Icon className={`w-5 h-5 flex-shrink-0 ${active ? "text-slate-900 dark:text-slate-500" : "text-gray-500 dark:text-gray-400"}`} />
              {(!isCollapsed || mobile) && <span>{item.label}</span>}
            </button>
          );
        }

        const isExpanded = expandedGroups[item.id];
        const hasActive = item.items.some((i) => i.id === currentPage);

        if (isCollapsed) {
          // Collapsed mode: show group icon only
          return (
            <div key={item.id} className="relative group">
              <button
                title={item.label}
                className={`w-full flex items-center justify-center px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${hasActive ? "bg-slate-50 dark:bg-slate-900/30 text-slate-950 dark:text-slate-500"
                  : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                  }`}
              >
                <Icon className={`w-5 h-5 ${hasActive ? "text-slate-900 dark:text-slate-500" : "text-gray-500 dark:text-gray-400"}`} />
              </button>
            </div>
          );
        }

        return (
          <div key={item.id}>
            <button
              onClick={() => toggleGroup(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium text-left transition-colors ${hasActive ? "text-slate-950 dark:text-slate-500" : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                }`}
              data-testid={`nav-${item.id}`}
            >
              <div className="flex items-center space-x-3">
                <Icon className={`w-5 h-5 ${hasActive ? "text-slate-900 dark:text-slate-500" : "text-gray-500 dark:text-gray-400"}`} />
                <span>{item.label}</span>
              </div>
              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
            {isExpanded && (
              <div className="ml-4 mt-0.5 mb-1 space-y-0.5 border-l-2 border-gray-200 dark:border-gray-700 pl-2">
                {item.items.map((subItem) => {
                  const active = currentPage === subItem.id;
                  return (
                    <button
                      key={subItem.id}
                      onClick={() => handleMenuClick(subItem.id)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${active
                        ? "bg-slate-50 dark:bg-slate-900/30 text-slate-950 dark:text-slate-500 font-medium"
                        : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                        }`}
                      data-testid={`nav-${subItem.id}`}
                    >
                      {subItem.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>

    {/* Bottom Controls */}
    <div className="border-t border-gray-200 dark:border-gray-800 p-2 space-y-1">
      <NotificationBell key={showHidden ? "hidden-on" : "hidden-off"} onNavigate={onNavigate || handleMenuClick} collapsed={isCollapsed && !mobile} />
      {canManageHiddenProjects && (
        <>
          <label
            className={`w-full flex items-center ${isCollapsed ? "justify-center" : "justify-between"} px-3 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300`}
            title="Show hidden projects"
          >
            {(!isCollapsed || mobile) && <span>Show hidden projects</span>}
            <Switch
              checked={!!showHidden}
              onCheckedChange={(checked) => onShowHiddenChange(!!checked)}
              data-testid="show-hidden-switch"
            />
          </label>
          <button
            onClick={() => handleMenuClick("hidden-projects-log")}
            className={`w-full text-left px-3 py-2 rounded-lg text-sm ${currentPage === "hidden-projects-log" ? "font-medium text-slate-950 dark:text-white" : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"}`}
            data-testid="nav-hidden-projects-log"
          >
            {(!isCollapsed || mobile) ? "Hidden projects log" : "Log"}
          </button>
        </>
      )}
      <button
        onClick={() => setDarkMode(!darkMode)}
        title={darkMode ? "Light Mode" : "Dark Mode"}
        className={`w-full flex items-center ${isCollapsed ? "justify-center" : "space-x-3"} px-3 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors`}
        data-testid="dark-mode-toggle"
      >
        {darkMode ? <Sun className="w-5 h-5 flex-shrink-0 text-yellow-500" /> : <Moon className="w-5 h-5 flex-shrink-0 text-gray-500" />}
        {(!isCollapsed || mobile) && <span>{darkMode ? "Light Mode" : "Dark Mode"}</span>}
      </button>
      <button
        onClick={handleLogout}
        className={`w-full flex items-center ${isCollapsed ? "justify-center" : "space-x-3"} px-3 py-2 rounded-lg text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors`}
      >
        <LogOut className="w-5 h-5 flex-shrink-0" />
        {(!isCollapsed || mobile) && <span>Log Out</span>}
      </button>
      {!mobile && (
        <button
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          className={`w-full flex items-center ${isCollapsed ? "justify-center" : "space-x-3"} px-3 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors`}
          data-testid="sidebar-toggle"
        >
          {collapsed ? <PanelLeftOpen className="w-5 h-5 flex-shrink-0 text-gray-500" /> : <PanelLeftClose className="w-5 h-5 flex-shrink-0 text-gray-500" />}
          {!isCollapsed && <span>Collapse</span>}
        </button>
      )}
      {(!isCollapsed || mobile) && (
        <div className="px-3 py-1 text-xs text-gray-400 dark:text-gray-500">
          aemje architect © 2026
        </div>
      )}
    </div>
  </aside>
);

function App() {
  const [pageHistory, setPageHistory] = useState(() => {
    try {
      const saved = localStorage.getItem("page-history");
      return saved ? JSON.parse(saved) : ["dashboard"];
    } catch (e) {
      return ["dashboard"];
    }
  });

  useEffect(() => {
    localStorage.setItem("page-history", JSON.stringify(pageHistory));
  }, [pageHistory]);

  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [showHidden, setShowHiddenState] = useState(() => isShowHiddenOn());
  const [expandedGroups, setExpandedGroups] = useState({
    "projects-menu": true,
    "vendors-menu": true,
    "staff-menu": true,
    "attendance-menu": false,
    "tasks-menu": false,
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hovering, setHovering] = useState(false);

  const currentPage = pageHistory[pageHistory.length - 1] || "dashboard";

  // Authentication State
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem("user");
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      return null;
    }
  });

  // Collapsed state
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem("sidebar-collapsed") === "true";
    } catch (e) {
      return false;
    }
  });

  // Dark mode
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem("dark-mode") === "true";
    } catch (e) {
      return false;
    }
  });

  useEffect(() => {
    localStorage.setItem("sidebar-collapsed", collapsed);
  }, [collapsed]);

  useEffect(() => {
    localStorage.setItem("dark-mode", darkMode);
    if (darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [darkMode]);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 1280 && window.innerWidth >= 1024) setCollapsed(true);
      else if (window.innerWidth >= 1280) setCollapsed(false);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const verifySession = async () => {
      const token = localStorage.getItem("token");
      if (token) {
        try {
          const response = await axios.get(`${BACKEND_URL}/api/auth/me`);
          setUser(response.data);
          localStorage.setItem("user", JSON.stringify(response.data));
          if (!response.data?.can_manage_hidden) {
            clearShowHidden();
            setShowHiddenState(false);
          }
        } catch (error) {
          endSessionAndReload(SESSION_ENDED_MESSAGE);
        }
      }
    };
    verifySession();
  }, []);

  const [searchOpenTarget, setSearchOpenTarget] = useState(null);
  const [searchFocusToken, setSearchFocusToken] = useState(0);

  const handleRefresh = () => setRefreshTrigger((prev) => prev + 1);
  const handleNavigate = (page) => {
    if (page !== currentPage) {
      setPageHistory((prev) => [...prev, page]);
    }
    setSidebarOpen(false);
  };

  const handleBack = () => {
    if (pageHistory.length > 1) setPageHistory((prev) => prev.slice(0, -1));
  };
  const handleMenuClick = (page) => handleNavigate(page);
  const handleOpenSearchResult = (result) => {
    if (!result?.page) return;
    setSearchOpenTarget({
      page: result.page,
      type: result.type,
      modal: result.open?.modal || null,
      id: result.open?.id || result.id,
    });
    handleNavigate(result.page);
  };
  const clearSearchOpenTarget = () => setSearchOpenTarget(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!user) return;
        handleNavigate("global-search");
        setSearchFocusToken((t) => t + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [user, currentPage]);
  const toggleGroup = (id) => setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  const finishLocalLogout = (message) => {
    clearClientSession();
    clearShowHidden();
    setShowHiddenState(false);
    setUser(null);
    setPageHistory(["dashboard"]);
    if (message) writeLoginMessage(message);
  };

  const handleLogout = async () => {
    try {
      await axios.post(`${BACKEND_URL}/api/auth/logout`);
    } catch {
      /* still clear the browser session */
    }
    broadcastSession("logout");
    finishLocalLogout("");
  };

  const handleIdleLogout = async () => {
    endingSession = true;
    try {
      await axios.post(`${BACKEND_URL}/api/auth/logout`);
    } catch {
      /* ignore */
    }
    broadcastSession("logout", IDLE_LOGOUT_MESSAGE);
    finishLocalLogout(IDLE_LOGOUT_MESSAGE);
  };

  useEffect(() => {
    if (!user) return undefined;
    const drop = (message) => {
      finishLocalLogout(message || SESSION_ENDED_MESSAGE);
    };
    let channel = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(SESSION_CHANNEL);
        channel.onmessage = (ev) => {
          if (ev?.data?.type === "logout") drop(ev.data.message || "");
        };
      }
    } catch {
      channel = null;
    }
    const onStorage = (e) => {
      if (e.key === "token" && !e.newValue) drop(SESSION_ENDED_MESSAGE);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      try {
        channel?.close();
      } catch {
        /* ignore */
      }
    };
  }, [user]);

  const handleShowHiddenChange = (on) => {
    setShowHidden(on);
    setShowHiddenState(!!on);
    setRefreshTrigger((prev) => prev + 1);
  };

  const [permissions, setPermissions] = useState([]);
  useEffect(() => {
    const fetchPermissions = async () => {
      try {
        const response = await axios.get(`${BACKEND_URL}/api/permissions`);
        setPermissions(response.data);
      } catch (error) {
        console.error("Failed to fetch permissions", error);
      }
    };
    if (user) fetchPermissions();
  }, [user]);

  const allowedModules = useMemo(() => {
    if (!user || !permissions) return [];
    return permissions
      .filter(p => p.role === user.role && p.is_enabled)
      .map(p => p.module_id);
  }, [user, permissions]);

  const isAllowedPage = useMemo(() => {
    return (pageId) => {
      if (!user) return false;
      if (pageId === "team-approvals") {
        // Managers with direct reports (not attendance-admin / ADMIN — they use Approvals).
        if (user.role === "ADMIN" || allowedModules.includes("attendance-admin")) return false;
        return (
          allowedModules.includes("attendance") && !!user.has_direct_reports
        );
      }
      if (pageId === "tasks") {
        return (
          user.role === "ADMIN" ||
          allowedModules.includes("tasks") ||
          allowedModules.includes("tasks-admin")
        );
      }
      if (pageId === "attendance-live" || pageId === "attendance-reports") {
        if (user.role === "ADMIN" || allowedModules.includes("attendance-admin")) return true;
        return (
          allowedModules.includes("attendance") && !!user.has_direct_reports
        );
      }
      if (user.role === "ADMIN") return true;
      if (pageId === "hidden-projects-log") return canManageHidden(user);
      if (pageId === "active-sessions") return user.role === "ADMIN";
      if (pageId === "global-search" || pageId === "dashboard") return true;
      const gate = PAGE_GATE[pageId] || pageId;
      return allowedModules.includes(gate);
    };
  }, [user, allowedModules]);

  const menuItems = useMemo(() => {
    if (!user) return [];
    const items = [
      { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, type: "single" },
      { id: "global-search", label: "Global Search", icon: Search, type: "single" },
      { id: "projects-menu", label: "Projects", icon: Briefcase, type: "group", items: [
          { id: "projects", label: "All Projects" }, 
          { id: "customer-payments", label: "Client Payments Received" }, 
          { id: "billing", label: "Billing" },
          { id: "inquiries", label: "Inquiries" }
      ] },
      { id: "vendors-menu", label: "Agency", icon: Users, type: "group", items: [{ id: "vendors", label: "All Agency" }, { id: "vendor-payments", label: "Agency Payments Entry" }, { id: "loose-expenses", label: "Loose Agency Expenses" }] },
      { id: "staff-menu", label: "Staff", icon: UserCog, type: "group", items: [{ id: "employees", label: "Employee Salary" }, { id: "staff-advances", label: "Bank Note" }, { id: "staff-cash", label: "Cash Note" }, { id: "staff-accounts", label: "Staff Accounts Ledger" }] },
      { id: "partner-menu", label: "Partners", icon: ShieldCheck, type: "group", items: [
        { id: "partner-master", label: "Partner Master" }, 
        { id: "partner-ledger", label: "Partner Accounts Ledger" },
        { id: "partner-profit-sharing", label: "Partner Profit Sharing" }
      ] },
      { id: "attendance-menu", label: "Attendance", icon: Clock, type: "group", items: [
        { id: "my-attendance", label: "My Attendance" },
        { id: "attendance-approvals", label: "Approvals" },
        { id: "team-approvals", label: "Team Approvals" },
        { id: "attendance-reports", label: "Reports" },
        { id: "attendance-live", label: "Live Tracker" },
        { id: "workplace-settings", label: "Workplace Settings" },
      ] },
      { id: "tasks", label: "Tasks", icon: ListTodo, type: "single" },
      { id: "task-settings", label: "Task Settings", icon: Settings, type: "single" },
      { id: "personal-loans", label: "Loans & Help", icon: HandCoins, type: "single" },
      { id: "general-expenses", label: "Office Expenses", icon: Wallet, type: "single" },
      { id: "service-expenses", label: "Turnkey Common Expenses", icon: ReceiptText, type: "single" },
      { id: "reports", label: "Reports", icon: FileText, type: "single" },
      { id: "user-management", label: "User Management", icon: UserCheck, type: "single" },
      { id: "active-sessions", label: "Active sessions", icon: Shield, type: "single" },
      { id: "role-management", label: "Role Management", icon: Shield, type: "single" },
      { id: "master-settings", label: "Master Settings", icon: Settings, type: "single" },
      { id: "database-backup", label: "Database Backup", icon: Database, type: "single" },
    ];

    const filterSub = (sub) => {
      if (sub.id === "team-approvals") return isAllowedPage("team-approvals");
      if (sub.id === "attendance-live") return isAllowedPage("attendance-live");
      if (sub.id === "attendance-reports") return isAllowedPage("attendance-reports");
      if (user.role === "ADMIN" && sub.id === "team-approvals") return false;
      if (user.role === "ADMIN") return true;
      return isAllowedPage(sub.id);
    };

    return items
      .map((item) => {
        if (item.type !== "group") return item;
        return {
          ...item,
          items: item.items.filter(filterSub),
        };
      })
      .filter((item) => {
        if (item.id === "global-search" || item.id === "dashboard") return true;
        if (item.id === "active-sessions") return user.role === "ADMIN";
        if (item.type === "single") {
          if (user.role === "ADMIN") return true;
          return isAllowedPage(item.id);
        }
        if (item.type === "group") return item.items.length > 0;
        return false;
      });
  }, [user, isAllowedPage]);

  // Shared task links (?task=AEM-12) open Tasks so the detail panel can resolve the code.
  useEffect(() => {
    if (!user || !isAllowedPage("tasks")) return;
    let taskRef = "";
    try {
      taskRef = new URLSearchParams(window.location.search).get("task") || "";
    } catch {
      return;
    }
    if (!taskRef) return;
    if (currentPage === "tasks") return;
    // Migrate legacy task page ids stored in page-history
    if (["my-tasks", "team-tasks", "my-reviews", "all-tasks"].includes(currentPage)) {
      setPageHistory((prev) => [...prev.slice(0, -1), "tasks"]);
      return;
    }
    setPageHistory((prev) => {
      const last = prev[prev.length - 1];
      if (last === "tasks") return prev;
      return [...prev, "tasks"];
    });
  }, [user, currentPage, isAllowedPage]);

  // Migrate old task menu pages → single Tasks page
  useEffect(() => {
    if (["my-tasks", "team-tasks", "my-reviews", "all-tasks"].includes(currentPage)) {
      setPageHistory((prev) => [...prev.slice(0, -1), "tasks"]);
    }
  }, [currentPage]);

  const isCollapsed = collapsed && !hovering;

  const renderContent = () => {
    if (!user) return null;
    const commonProps = {
      onUpdate: handleRefresh,
      onNavigate: handleNavigate,
      onBack: handleBack,
      canGoBack: pageHistory.length > 1,
      openTarget: searchOpenTarget,
      onOpenTargetConsumed: clearSearchOpenTarget,
    };
    return (
      <>
        <PageWrapper id="dashboard" currentPage={currentPage} allowed={isAllowedPage('dashboard')}>
          <Dashboard
            refreshTrigger={refreshTrigger}
            onNavigate={handleNavigate}
            showAttendanceWidget={isAllowedPage("my-attendance")}
            showTasksWidget={isAllowedPage("tasks")}
          />
        </PageWrapper>
        <PageWrapper id="global-search" currentPage={currentPage} allowed={isAllowedPage('global-search')}>
          <GlobalSearch onOpenSearchResult={handleOpenSearchResult} autoFocusToken={searchFocusToken} />
        </PageWrapper>
        <PageWrapper id="projects" currentPage={currentPage} allowed={isAllowedPage('projects')}><Projects {...commonProps} /></PageWrapper>
        <PageWrapper id="inquiries" currentPage={currentPage} allowed={isAllowedPage('inquiries')}><Inquiries {...commonProps} /></PageWrapper>
        <PageWrapper id="vendors" currentPage={currentPage} allowed={isAllowedPage('vendors')}><Vendors {...commonProps} /></PageWrapper>
        <PageWrapper id="vendor-payments" currentPage={currentPage} allowed={isAllowedPage('vendor-payments')}><VendorPayments {...commonProps} /></PageWrapper>
        <PageWrapper id="customer-payments" currentPage={currentPage} allowed={isAllowedPage('customer-payments')}><CustomerPayments {...commonProps} /></PageWrapper>
        <PageWrapper id="billing" currentPage={currentPage} allowed={isAllowedPage('billing')}><Billing {...commonProps} /></PageWrapper>
        <PageWrapper id="general-expenses" currentPage={currentPage} allowed={isAllowedPage('general-expenses')}><GeneralExpenses {...commonProps} /></PageWrapper>
        <PageWrapper id="service-expenses" currentPage={currentPage} allowed={isAllowedPage('service-expenses')}><ServiceExpenses {...commonProps} /></PageWrapper>
        <PageWrapper id="reports" currentPage={currentPage} allowed={isAllowedPage('reports')}><Reports {...commonProps} /></PageWrapper>
        <PageWrapper id="employees" currentPage={currentPage} allowed={isAllowedPage('employees')}><Staff {...commonProps} staffTypeFilter="EMPLOYEE" /></PageWrapper>
        <PageWrapper id="partner-master" currentPage={currentPage} allowed={isAllowedPage('partner-master')}><Staff {...commonProps} staffTypeFilter="PARTNER" /></PageWrapper>
        <PageWrapper id="staff-advances" currentPage={currentPage} allowed={isAllowedPage('staff-advances')}><StaffTransactions {...commonProps} ledgerType="BANK" staffTypeFilter="EMPLOYEE" /></PageWrapper>
        <PageWrapper id="staff-cash" currentPage={currentPage} allowed={isAllowedPage('staff-cash')}><StaffTransactions {...commonProps} ledgerType="CASH" staffTypeFilter="EMPLOYEE" /></PageWrapper>
        <PageWrapper id="staff-accounts" currentPage={currentPage} allowed={isAllowedPage('staff-accounts')}><StaffAccounts {...commonProps} staffTypeFilter="EMPLOYEE" /></PageWrapper>
        <PageWrapper id="partner-ledger" currentPage={currentPage} allowed={isAllowedPage('partner-ledger')}><StaffAccounts {...commonProps} staffTypeFilter="PARTNER" /></PageWrapper>
        <PageWrapper id="partner-profit-sharing" currentPage={currentPage} allowed={isAllowedPage('partner-profit-sharing')}><PartnerProfitSharing {...commonProps} /></PageWrapper>
        <PageWrapper id="personal-loans" currentPage={currentPage} allowed={isAllowedPage('personal-loans')}><PersonalLoans {...commonProps} /></PageWrapper>
        <PageWrapper id="user-management" currentPage={currentPage} allowed={isAllowedPage('user-management')}><UserManagement {...commonProps} /></PageWrapper>
        <PageWrapper id="active-sessions" currentPage={currentPage} allowed={isAllowedPage("active-sessions")}><ActiveSessions /></PageWrapper>
        <PageWrapper id="role-management" currentPage={currentPage} allowed={isAllowedPage('role-management')}><RoleManagement {...commonProps} /></PageWrapper>
        <PageWrapper id="master-settings" currentPage={currentPage} allowed={isAllowedPage('master-settings')}><MasterSettings {...commonProps} /></PageWrapper>
        <PageWrapper id="database-backup" currentPage={currentPage} allowed={isAllowedPage('database-backup')}><DatabaseBackup {...commonProps} /></PageWrapper>
        <PageWrapper id="loose-expenses" currentPage={currentPage} allowed={isAllowedPage('loose-expenses')}><LooseExpenses {...commonProps} /></PageWrapper>
        <PageWrapper id="my-attendance" currentPage={currentPage} allowed={isAllowedPage('my-attendance')}><MyAttendance {...commonProps} /></PageWrapper>
        <PageWrapper id="attendance-approvals" currentPage={currentPage} allowed={isAllowedPage('attendance-approvals')}><Approvals {...commonProps} teamOnly={false} /></PageWrapper>
        <PageWrapper id="team-approvals" currentPage={currentPage} allowed={isAllowedPage('team-approvals')}><Approvals {...commonProps} teamOnly /></PageWrapper>
        <PageWrapper id="attendance-reports" currentPage={currentPage} allowed={isAllowedPage('attendance-reports')}><AttendanceReports {...commonProps} /></PageWrapper>
        <PageWrapper id="attendance-live" currentPage={currentPage} allowed={isAllowedPage('attendance-live')}><LiveTracker {...commonProps} /></PageWrapper>
        <PageWrapper id="workplace-settings" currentPage={currentPage} allowed={isAllowedPage('workplace-settings')}><WorkplaceSettings {...commonProps} /></PageWrapper>
        <PageWrapper id="tasks" currentPage={currentPage} allowed={isAllowedPage('tasks')}><Tasks {...commonProps} /></PageWrapper>
        <PageWrapper id="task-settings" currentPage={currentPage} allowed={isAllowedPage('task-settings')}><TaskSettings {...commonProps} /></PageWrapper>
        <PageWrapper id="hidden-projects-log" currentPage={currentPage} allowed={isAllowedPage("hidden-projects-log")}>
          <HiddenProjectsLog onBack={handleBack} canGoBack={pageHistory.length > 1} />
        </PageWrapper>
      </>
    );
  };

  const sidebarProps = {
    isCollapsed, collapsed, setCollapsed, setHovering, darkMode, setDarkMode, currentPage, handleMenuClick, handleLogout, toggleGroup, expandedGroups, menuItems, onNavigate: handleNavigate,
    canManageHiddenProjects: canManageHidden(user),
    showHidden: canManageHidden(user) && showHidden,
    onShowHiddenChange: handleShowHiddenChange,
  };

  if (!user) {
    return (
      <div className={darkMode ? "dark" : ""}>
        <Login onLoginSuccess={setUser} />
        <Toaster position="top-right" theme={darkMode ? "dark" : "light"} />
      </div>
    );
  }

  return (
    <div className={`min-h-screen flex ${darkMode ? "dark" : ""}`}>
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex w-full">
        <div className="hidden lg:block sticky top-0 h-screen z-30"><Sidebar {...sidebarProps} /></div>
        {sidebarOpen && (
          <>
            <div className="fixed inset-0 bg-black bg-opacity-50 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
            <div className="fixed inset-y-0 left-0 z-50 lg:hidden"><Sidebar {...sidebarProps} mobile /></div>
          </>
        )}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="lg:hidden bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-4 py-3 flex items-center justify-between sticky top-0 z-30">
            <button onClick={() => setSidebarOpen(true)} className="text-gray-600 dark:text-gray-300"><Menu className="w-6 h-6" /></button>
            <div className="flex items-center space-x-2"><img src="/logo.png" alt="aemje" className="h-8 w-auto object-contain" /><span className="font-semibold text-gray-900 dark:text-white">aemje architect</span></div>
            <button onClick={() => setDarkMode(!darkMode)} className="text-gray-600 dark:text-gray-300">{darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}</button>
          </header>
          {canManageHidden(user) && showHidden && (
            <div className="bg-yellow-300 text-yellow-950 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-sm font-medium" data-testid="hidden-banner">
              <span>Showing hidden projects – figures include them</span>
              <button
                type="button"
                onClick={() => handleShowHiddenChange(false)}
                className="px-3 py-1 rounded-md bg-yellow-950 text-yellow-50 text-xs font-semibold"
              >
                Turn off
              </button>
            </div>
          )}
          <main key={showHidden ? "show-hidden" : "hide-hidden"} className="flex-1 p-3 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{renderContent()}</main>
        </div>
        <IdleLogout onIdleLogout={handleIdleLogout} />
        <Toaster position="top-right" theme={darkMode ? "dark" : "light"} />
      </div>
    </div>
  );
}

export default App;

