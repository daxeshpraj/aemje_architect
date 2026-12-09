import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { 
  Shield, 
  CheckCircle2, 
  XCircle, 
  Lock, 
  Unlock, 
  Settings2, 
  UserCheck, 
  LayoutDashboard,
  Briefcase,
  Users,
  FileText,
  CreditCard,
  MessageSquare,
  AlertCircle,
  Save,
  Loader2,
  ReceiptText,
  ShieldCheck,
  HandCoins,
  Wallet,
  Clock,
  ListTodo
} from 'lucide-react';
import { toast } from 'sonner';

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL || '';
const API = `${BACKEND_URL}/api`;

const RoleManagement = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [loaded, setLoaded] = useState(false);
  
  const roles = [
    { id: 'ADMIN', name: 'Administrator', description: 'Full access to all modules and settings' },
    { id: 'STAFF', name: 'Staff Member', description: 'Access to projects, feed, and basic transactions' },
    { id: 'USER', name: 'General User', description: 'Limited view-only access to assigned projects' }
  ];

  const modules = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'inquiries', label: 'Inquiry Management', icon: MessageSquare },
    { id: 'projects', label: 'Project Management', icon: Briefcase },
    { id: 'customer-payments', label: 'Client Payments', icon: CreditCard },
    { id: 'vendors', label: 'Agency (Vendors)', icon: Users },
    { id: 'vendor-payments', label: 'Agency Payments', icon: CreditCard },
    { id: 'vendors-menu', label: 'Loose Agency Expenses', icon: ReceiptText },
    { id: 'staff-menu', label: 'Staff Accounts & Salary', icon: UserCheck },
    { id: 'partner-menu', label: 'Partner Accounts', icon: ShieldCheck },
    { id: 'attendance', label: 'Attendance (My Attendance)', icon: Clock },
    { id: 'attendance-admin', label: 'Attendance Admin (Approvals / Reports / Live / Settings)', icon: Clock },
    { id: 'tasks', label: 'Tasks (My / Reviews)', icon: ListTodo },
    { id: 'tasks-admin', label: 'Tasks Admin', icon: ListTodo },
    { id: 'personal-loans', label: 'Personal Loans & Help', icon: HandCoins },
    { id: 'general-expenses', label: 'Office Expenses', icon: Wallet },
    { id: 'service-expenses', label: 'Turnkey Expenses', icon: ReceiptText },
    { id: 'reports', label: 'Reports & Analytics', icon: FileText },
    { id: 'user-management', label: 'User Management', icon: Shield },
    { id: 'role-management', label: 'Role Management', icon: Shield },
    { id: 'master-settings', label: 'Master Settings', icon: Settings2 },
    { id: 'database-backup', label: 'Database Backup', icon: Settings2 }
  ];

  const knownRoles = new Set(roles.map((r) => r.id));

  const [permissions, setPermissions] = useState({
    ADMIN: modules.map(m => m.id),
    STAFF: [],
    USER: []
  });

  useEffect(() => {
    fetchPermissions();
  }, []);

  const fetchPermissions = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      setLoaded(false);
      const response = await axios.get(`${API}/permissions`);
      const rows = Array.isArray(response.data) ? response.data : [];
      const newPerms = { ADMIN: modules.map(m => m.id), STAFF: [], USER: [] };
      rows.forEach((p) => {
        // Ignore roles not managed on this page (e.g. legacy OWNER rows).
        if (!p?.is_enabled || !knownRoles.has(p.role) || p.role === 'ADMIN') return;
        if (!newPerms[p.role].includes(p.module_id)) {
          newPerms[p.role].push(p.module_id);
        }
      });
      setPermissions(newPerms);
      setLoaded(true);
    } catch (error) {
      setLoaded(false);
      setLoadError(error?.response?.data?.detail || error?.message || "Failed to load permissions");
      toast.error("Failed to load permissions");
    } finally {
      setLoading(false);
    }
  };

  const togglePermission = (roleId, moduleId) => {
    if (!loaded || loadError) return;
    if (roleId === 'ADMIN') {
       toast.info("Administrator permissions are fixed");
       return;
    }
    
    setPermissions(prev => {
      const rolePerms = prev[roleId];
      if (rolePerms.includes(moduleId)) {
        return { ...prev, [roleId]: rolePerms.filter(id => id !== moduleId) };
      } else {
        return { ...prev, [roleId]: [...rolePerms, moduleId] };
      }
    });
  };

  const handleSave = async () => {
    if (!loaded || loadError) {
      toast.error("Cannot save until permissions load successfully");
      return;
    }
    setSaving(true);
    try {
      const payload = [];
      Object.keys(permissions).forEach(role => {
        modules.forEach(m => {
          payload.push({
            role: role,
            module_id: m.id,
            is_enabled: permissions[role].includes(m.id)
          });
        });
      });
      await axios.post(`${API}/permissions/sync`, payload);
      toast.success("Permissions saved to database");
    } catch (error) {
      const detail = error?.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Failed to save permissions");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 text-center">
        <Loader2 className="w-10 h-10 animate-spin mx-auto text-slate-300" />
        <p className="mt-4 text-gray-500">Loading permission system...</p>
      </div>
    );
  }

  if (loadError || !loaded) {
    return (
      <div className="py-20 text-center space-y-4">
        <AlertCircle className="w-10 h-10 mx-auto text-red-500" />
        <p className="text-gray-900 dark:text-white font-semibold">Could not load permissions</p>
        <p className="text-sm text-gray-500 dark:text-gray-400 max-w-md mx-auto">
          {typeof loadError === "string" ? loadError : "Request failed. Save is disabled so empty defaults are not written."}
        </p>
        <button
          onClick={fetchPermissions}
          className="inline-flex items-center gap-2 bg-slate-900 hover:bg-slate-950 text-white px-5 py-2.5 rounded-xl font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Shield className="w-6 h-6 text-slate-700" />
            Role & Permission Management
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Configure module-level access for different user roles</p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving || !loaded || !!loadError}
          className="flex items-center space-x-2 bg-slate-900 hover:bg-slate-950 text-white px-6 py-3 rounded-xl shadow-lg shadow-slate-700/20 transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none font-semibold"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>Save Changes</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {roles.map(role => (
          <div key={role.id} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm overflow-hidden flex flex-col">
            <div className="p-5 border-b border-gray-50 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/50">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-bold text-gray-900 dark:text-white">{role.name}</h3>
                <span className={`text-[10px] font-black px-2 py-0.5 rounded uppercase tracking-widest ${
                  role.id === 'ADMIN' ? 'bg-purple-100 text-purple-700' : 
                  role.id === 'STAFF' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-700'
                }`}>
                  {role.id}
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">{role.description}</p>
            </div>
            
            <div className="p-4 flex-grow space-y-2">
              {modules.map(module => {
                const hasPermission = permissions[role.id].includes(module.id);
                const isLocked = role.id === 'ADMIN';
                
                return (
                  <button
                    key={module.id}
                    onClick={() => togglePermission(role.id, module.id)}
                    disabled={isLocked}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border transition-all ${
                      hasPermission 
                        ? 'bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700' 
                        : 'bg-transparent border-gray-100 dark:border-gray-800 opacity-60'
                    } ${!isLocked && 'hover:border-slate-400'}`}
                  >
                    <div className="flex items-center gap-3">
                      <module.icon className={`w-4 h-4 ${hasPermission ? 'text-slate-900 dark:text-slate-400' : 'text-gray-400'}`} />
                      <span className={`text-sm font-medium ${hasPermission ? 'text-gray-900 dark:text-white' : 'text-gray-500'}`}>
                        {module.label}
                      </span>
                    </div>
                    {hasPermission ? (
                      <CheckCircle2 className="w-4 h-4 text-green-600" />
                    ) : (
                      <XCircle className="w-4 h-4 text-gray-300 dark:text-gray-700" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-800 rounded-2xl p-4 flex gap-3">
        <AlertCircle className="w-5 h-5 text-blue-600 dark:text-blue-500 flex-shrink-0" />
        <div className="text-sm text-blue-800 dark:text-blue-400">
          <p className="font-bold mb-1">Live Permission Sync</p>
          <p>Saving changes here will immediately update the accessible modules for all users in these roles. The sidebar will refresh upon their next page load or navigation.</p>
        </div>
      </div>
    </div>
  );
};

export default RoleManagement;
