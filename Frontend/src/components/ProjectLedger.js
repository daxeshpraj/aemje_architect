import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { 
  ArrowLeft, BookOpen, Search, Filter, Calendar, 
  Download, FileText, FileSpreadsheet, Plus, 
  TrendingUp, TrendingDown, Wallet, Pencil, Trash2, X, RefreshCcw
} from 'lucide-react';
import {
  formatLooseExpenseDate,
  generateProjectLedgerPDF,
  generateAdditionalWorkPDF,
} from '../utils/pdfGenerator';
import HideProjectsDialog from './HideProjectsDialog';
import { canManageHidden, isShowHiddenOn } from '@/lib/hiddenProjects';

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const ProjectLedger = ({ project, onBack, onUpdate }) => {
  const [ledgerData, setLedgerData] = useState({ ledger: [], summary: {}, project: {} });
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [filters, setFilters] = useState({
    startDate: "",
    endDate: "",
    type: "all" // Inflow or Outflow
  });
  const [selectedRows, setSelectedRows] = useState([]);
  const [isContractModalOpen, setIsContractModalOpen] = useState(false);
  const [vendors, setVendors] = useState([]);
  const [additionalWorks, setAdditionalWorks] = useState([]);
  const [isWorkModalOpen, setIsWorkModalOpen] = useState(false);
  const [editingWork, setEditingWork] = useState(null);
  const [hideAction, setHideAction] = useState(null);
  const owner = canManageHidden();
  const hiddenNow = !!project.is_hidden && isShowHiddenOn();

  useEffect(() => {
    fetchLedger();
    fetchAdditionalWorks();
  }, [project.id]);

  const fetchAdditionalWorks = async (id = project.id) => {
    try {
      const response = await axios.get(`${API}/additional-work`, { params: { project_id: id } });
      setAdditionalWorks(response.data);
    } catch (err) {
      console.error("Failed to fetch additional works:", err);
    }
  };

  const fetchLedger = async (id = project.id) => {
    setLoading(true);
    try {
      const response = await axios.get(`${API}/projects/${id}/ledger`);
      setLedgerData(response.data);
      await fetchAdditionalWorks(id);
    } catch (err) {
      toast.error("Failed to fetch project ledger");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAdditionalWork = async (id) => {
    if (!window.confirm("Are you sure you want to delete this additional work entry?")) return;
    try {
      await axios.delete(`${API}/additional-work/${id}`);
      toast.success("Additional work item deleted");
      fetchAdditionalWorks();
      fetchLedger(); // Refresh ledger and totals
    } catch (err) {
      toast.error("Failed to delete additional work");
    }
  };

  const fetchVendors = async () => {
    try {
      const response = await axios.get(`${API}/vendors`);
      setVendors(response.data);
    } catch (err) {
      console.error("Error fetching vendors:", err);
    }
  };

  useEffect(() => {
    fetchVendors();
  }, []);

  const formatCurrency = (amount) => {
    const value = typeof amount === 'number' ? amount : parseFloat(amount);
    if (isNaN(value)) return "₹ 0";
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "-";
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return "-";
    return date.toLocaleString("en-IN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  };

  const formatLedgerDate = (item) =>
    item?.source_type === "loose_expense"
      ? formatLooseExpenseDate(item.date)
      : formatDate(item.date);

  // Filtering Logic
  const filteredLedger = ledgerData.ledger.filter(item => {
    const matchesSearch = item.particulars.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         item.category.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         (item.reference && item.reference.toLowerCase().includes(searchTerm.toLowerCase()));
    
    const matchesType = filters.type === "all" || item.type === filters.type;
    
    let matchesDate = true;
    if (filters.startDate) matchesDate = matchesDate && new Date(item.date) >= new Date(filters.startDate);
    if (filters.endDate) matchesDate = matchesDate && new Date(item.date) <= new Date(filters.endDate);
    
    return matchesSearch && matchesType && matchesDate;
  });

  const toggleSelectAll = () => {
    if (selectedRows.length === filteredLedger.length) {
      setSelectedRows([]);
    } else {
      setSelectedRows(filteredLedger.map(item => item.id));
    }
  };

  const toggleRow = (id) => {
    setSelectedRows(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  // Export to PDF
  const handleExportPDF = () => {
    generateProjectLedgerPDF(project, ledgerData, filteredLedger);
  };

  // Export to Excel (CSV)
  const exportExcel = () => {
    const metadata = [
      `"Project Name:", "${(ledgerData.project?.name || project.name).replace(/"/g, '""')}"`,
      `"Client Name:", "${(ledgerData.project?.client_name || project.client_name).replace(/"/g, '""')}"`,
      `"Original Contract Value:", "${ledgerData.project?.original_contract_amount ?? project.original_contract_amount ?? project.contract_amount}"`,
      `"Revised Contract Value:", "${ledgerData.project?.contract_amount || project.contract_amount}"`,
      `"Scope Adjustment:", "${ledgerData.project?.scope_adjustment || 0}"`,
      `"Total Received:", "${ledgerData.summary?.total_received || 0}"`,
      `"Total Spent:", "${ledgerData.summary?.total_spent || 0}"`,
      `"Net Project Profit:", "${ledgerData.summary?.net_balance || 0}"`,
      "" // Empty line separating metadata from table
    ];

    const agencyHeaders = ["Agency Ledger Name", "Type", "Contract Amt", "Paid Till Date", "Remaining", "Status"];
    const agencyRows = (ledgerData.vendor_summary || []).map((v) => {
      const isScope = v.source_type === "scope" || String(v.vendor_id || "").startsWith("scope:");
      const remaining = v.remaining ?? ((v.contract_amount || 0) - (v.total_paid || 0));
      const status = remaining <= 0 && (v.contract_amount || 0) > 0 ? "PAID" : "PENDING";
      return [
        `"${(v.vendor_name || "").replace(/"/g, '""')}"`,
        isScope ? "Scope" : "Vendor",
        v.contract_amount || 0,
        v.total_paid || 0,
        remaining,
        status
      ].join(",");
    });

    const headers = ["Date", "Particulars", "Category", "Type", "Amount", "Reference", "Running Balance"];
    const rows = filteredLedger.map(item => [
      `"${formatLedgerDate(item)}"`,
      `"${(item.particulars || '').replace(/"/g, '""')}"`,
      `"${(item.category || '').replace(/"/g, '""')}"`,
      `"${(item.type || '').replace(/"/g, '""')}"`,
      item.amount,
      `"${(item.reference || '').replace(/"/g, '""')}"`,
      item.balance
    ]);

    const csvContent = [
      ...metadata,
      ...(agencyRows.length > 0 ? [agencyHeaders.join(","), ...agencyRows, ""] : []),
      headers.join(","),
      ...rows.map(e => e.join(","))
    ].join("\n");

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `Ledger_${ledgerData.project.name.replace(/\s+/g, '_')}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Excel/CSV exported successfully");
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900"></div>
        <p className="mt-4 text-gray-600">Loading project financials...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
      {/* Header Section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <button onClick={onBack} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors text-gray-600 dark:text-gray-400">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <BookOpen className="w-6 h-6 text-slate-900" />
              Project Ledger: {ledgerData.project?.name || project.name}
            </h1>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
              Detailed financial history for {ledgerData.project?.client_name || project.client_name}
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          {owner && (
            <button
              type="button"
              onClick={() => setHideAction(hiddenNow ? "unhide" : "hide")}
              className="px-3 py-2 text-sm rounded-lg border border-gray-200 dark:border-gray-700"
            >
              {hiddenNow ? "Unhide project" : "Hide project"}
            </button>
          )}
          <button
            onClick={fetchLedger}
            disabled={loading}
            className="p-2 text-gray-500 hover:text-slate-900 dark:hover:text-slate-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors disabled:opacity-50"
            title="Refresh Ledger"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button onClick={handleExportPDF} className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg text-sm font-medium hover:bg-gray-50 transition-all text-red-600">
            <FileText className="w-4 h-4" /> PDF
          </button>
          <button onClick={exportExcel} className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg text-sm font-medium hover:bg-gray-50 transition-all text-green-600">
            <FileSpreadsheet className="w-4 h-4" /> Excel
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${(ledgerData.summary?.total_discount || 0) > 0 ? "lg:grid-cols-6" : "lg:grid-cols-5"} gap-6`}>
        <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Original Contract</p>
              <p className="text-2xl font-bold text-slate-800 dark:text-slate-100 mt-1">{formatCurrency(ledgerData.project?.original_contract_amount ?? ledgerData.summary?.original_contract_amount ?? 0)}</p>
            </div>
            <div className="w-12 h-12 bg-slate-50 dark:bg-slate-900/20 rounded-lg flex items-center justify-center">
              <BookOpen className="w-6 h-6 text-slate-600" />
            </div>
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-indigo-100 dark:border-indigo-900 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-indigo-600 uppercase tracking-wider">Revised Contract</p>
              <p className="text-2xl font-bold text-indigo-700 dark:text-indigo-300 mt-1">{formatCurrency(ledgerData.project?.contract_amount || 0)}</p>
              {(ledgerData.project?.scope_adjustment || 0) !== 0 && (
                <p className="text-[10px] text-gray-400 mt-1">
                  Scopes {ledgerData.project.scope_adjustment > 0 ? "+" : "−"}{formatCurrency(Math.abs(ledgerData.project.scope_adjustment))}
                </p>
              )}
            </div>
            <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-900/20 rounded-lg flex items-center justify-center">
              <BookOpen className="w-6 h-6 text-indigo-600" />
            </div>
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Received</p>
              <p className="text-2xl font-bold text-green-600 mt-1">{formatCurrency(ledgerData.summary?.total_received || 0)}</p>
            </div>
            <div className="w-12 h-12 bg-green-50 dark:bg-green-900/20 rounded-lg flex items-center justify-center">
              <TrendingUp className="w-6 h-6 text-green-600" />
            </div>
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Spent</p>
              <p className="text-2xl font-bold text-red-600 mt-1">{formatCurrency(ledgerData.summary?.total_spent || 0)}</p>
            </div>
            <div className="w-12 h-12 bg-red-50 dark:bg-red-900/20 rounded-lg flex items-center justify-center">
              <TrendingDown className="w-6 h-6 text-red-600" />
            </div>
          </div>
        </div>
        {(ledgerData.summary?.total_discount || 0) > 0 && (
          <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Discounts Given</p>
                <p className="text-2xl font-bold text-amber-600 mt-1">{formatCurrency(ledgerData.summary?.total_discount || 0)}</p>
              </div>
              <div className="w-12 h-12 bg-amber-50 dark:bg-amber-900/20 rounded-lg flex items-center justify-center">
                <TrendingDown className="w-6 h-6 text-amber-600" />
              </div>
            </div>
          </div>
        )}
        <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-slate-200 dark:border-slate-900 shadow-sm bg-slate-50/30 dark:bg-slate-900/10">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-900 uppercase tracking-wider">Net Project Profit</p>
              <p className={`text-2xl font-bold mt-1 ${(ledgerData.summary?.net_balance || 0) >= 0 ? 'text-slate-900' : 'text-red-600'}`}>
                {formatCurrency(ledgerData.summary?.net_balance || 0)}
              </p>
            </div>
            <div className="w-12 h-12 bg-slate-100 dark:bg-slate-900/30 rounded-lg flex items-center justify-center">
              <Wallet className="w-6 h-6 text-slate-900" />
            </div>
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex-1 min-w-[250px] relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search particulars, category or reference..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-slate-700"
            />
          </div>
          
          <select
            value={filters.type}
            onChange={(e) => setFilters({ ...filters, type: e.target.value })}
            className="px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
          >
            <option value="all">All Transactions</option>
            <option value="Inflow">Payments Received</option>
            <option value="Outflow">Payments Spent</option>
          </select>

          <div className="flex items-center gap-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2">
            <Calendar className="w-4 h-4 text-gray-400" />
            <input
              type="date"
              value={filters.startDate}
              onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
              className="bg-transparent border-none text-sm py-2 focus:ring-0"
            />
            <span className="text-gray-300">|</span>
            <input
              type="date"
              value={filters.endDate}
              onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
              className="bg-transparent border-none text-sm py-2 focus:ring-0"
            />
          </div>
          
          {(searchTerm || filters.type !== "all" || filters.startDate || filters.endDate) && (
            <button 
              onClick={() => { setSearchTerm(""); setFilters({ startDate: "", endDate: "", type: "all" }); }}
              className="text-xs text-red-600 hover:underline font-medium p-2"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Agency Ledger (Vendor Summary + Scope Bifurcation) */}
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <Wallet className="w-5 h-5 text-slate-900" />
              Agency Ledger (Project-wise)
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">Vendor contracts plus project bifurcation scopes (scopes deduct from Total Contract)</p>
          </div>
          <button 
            onClick={() => setIsContractModalOpen(true)}
            className="flex items-center gap-2 text-sm font-semibold text-slate-900 hover:text-slate-700 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200"
          >
            <Plus className="w-4 h-4" /> Manage Contracts
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
            <thead className="bg-gray-50/50 dark:bg-gray-800/50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Name</th>
                <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 uppercase">Contract Amt</th>
                <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 uppercase">Paid Till Date</th>
                <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 uppercase">Remaining</th>
                <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 uppercase">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {ledgerData.vendor_summary?.map((v) => {
                const isScope = v.source_type === "scope" || String(v.vendor_id || "").startsWith("scope:");
                return (
                  <tr key={v.vendor_id} className={`hover:bg-gray-50/50 ${isScope ? "bg-indigo-50/30" : ""}`}>
                    <td className="px-6 py-4 text-sm font-medium text-gray-900">
                      <div className="flex items-center gap-2">
                        <span>{v.vendor_name}</span>
                        {isScope && (
                          <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider rounded bg-indigo-100 text-indigo-700">
                            Scope
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-sm text-right text-gray-900 font-bold">{formatCurrency(v.contract_amount)}</td>
                    <td className="px-6 py-4 text-sm text-right text-green-600 font-semibold">{formatCurrency(v.total_paid)}</td>
                    <td className={`px-6 py-4 text-sm text-right font-bold ${v.remaining > 0 ? 'text-orange-600' : 'text-slate-900'}`}>
                      {formatCurrency(v.remaining)}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${v.remaining <= 0 && v.contract_amount > 0 ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'}`}>
                        {v.remaining <= 0 && v.contract_amount > 0 ? 'PAID' : 'PENDING'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {(!ledgerData.vendor_summary || ledgerData.vendor_summary.length === 0) && (
                <tr>
                  <td colSpan="5" className="px-6 py-8 text-center text-gray-500 text-sm italic">
                    No agency contracts, scopes, or payments found for this project.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sub-projects Section */}
      {ledgerData.sub_projects?.length > 0 && (
        <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-6">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-slate-900" />
            Sub-Projects (Bifurcation)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {ledgerData.sub_projects.map(sub => (
              <div key={sub.id} className="p-4 border rounded-lg hover:border-slate-400 transition-colors cursor-pointer" onClick={() => { fetchLedger(sub.id); }}>
                <h4 className="font-bold text-slate-900">{sub.name}</h4>
                <p className="text-xs text-gray-500 mt-1">Status: {sub.status}</p>
                <div className="mt-3 flex justify-between items-center">
                  <span className="text-sm font-semibold text-slate-700">{formatCurrency(sub.contract_amount || 0)}</span>
                  <span className="text-[10px] text-gray-400 uppercase font-bold">View Ledger →</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ledger Table */}
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-gray-50/50 dark:bg-gray-800/50">
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-slate-900 dark:text-slate-400" />
              Project Transactions Ledger
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Consolidated cash payments, vendor liabilities, and scope variations
            </p>
          </div>
          <div className="flex gap-2 w-full sm:w-auto">
            {additionalWorks.length > 0 && (
              <button 
                onClick={() => generateAdditionalWorkPDF(ledgerData.project, additionalWorks)}
                className="flex items-center gap-2 text-xs font-semibold text-red-600 hover:text-red-705 bg-red-50 dark:bg-red-950/20 px-3 py-1.5 rounded-lg border border-red-200"
              >
                <FileText className="w-3.5 h-3.5" /> Share Statement
              </button>
            )}
            <button 
              onClick={() => { setEditingWork(null); setIsWorkModalOpen(true); }}
              className="flex items-center gap-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 px-3 py-1.5 rounded-lg transition-colors shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" /> Add Extra/Reduced Work
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className="px-6 py-4 text-left w-10">
                  <input 
                    type="checkbox" 
                    className="rounded border-gray-300 text-slate-900"
                    checked={selectedRows.length > 0 && selectedRows.length === filteredLedger.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Particulars</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Category</th>
                <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-green-600">Inflow (+)</th>
                <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-red-600">Outflow (-)</th>
                <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Balance</th>
                <th className="px-6 py-4 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {filteredLedger.map((item) => (
                <tr key={item.id} className={`hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors group ${selectedRows.includes(item.id) ? 'bg-slate-50/50 dark:bg-slate-900/10' : ''}`}>
                  <td className="px-6 py-4">
                    <input 
                      type="checkbox" 
                      className="rounded border-gray-300 text-slate-900"
                      checked={selectedRows.includes(item.id)}
                      onChange={() => toggleRow(item.id)}
                    />
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {formatLedgerDate(item)}
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-sm font-medium text-gray-900 dark:text-white">{item.particulars}</div>
                    {item.reference && (
                      <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">Ref: {item.reference}</div>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`px-2 py-1 text-[10px] font-bold rounded-full uppercase tracking-wider ${
                      item.type === 'Inflow' 
                        ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' 
                        : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                    }`}>
                      {item.category}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-semibold text-green-600">
                    {item.type === 'Inflow' ? formatCurrency(item.amount) : "-"}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-semibold text-red-600">
                    {item.type === 'Outflow' ? formatCurrency(item.amount) : "-"}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-gray-900 dark:text-white bg-gray-50/30 dark:bg-gray-800/30">
                    {formatCurrency(item.balance)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-center">
                    {item.is_additional_work ? (
                      <div className="flex justify-center gap-2">
                        <button 
                          onClick={() => {
                            const workObj = additionalWorks.find(w => w.id === item.id);
                            if (workObj) {
                              setEditingWork(workObj);
                              setIsWorkModalOpen(true);
                            }
                          }}
                          className="p-1 text-slate-600 hover:text-slate-900"
                          title="Edit"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button 
                          onClick={() => handleDeleteAdditionalWork(item.id)}
                          className="p-1 text-red-600 hover:text-red-950"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex justify-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                         <p className="text-[10px] text-gray-400 italic">Manage in original module</p>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {filteredLedger.length === 0 && (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-gray-500 dark:text-gray-400 italic">
                    No transactions found matching your criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      
      {/* Bottom Info */}
      <div className="flex justify-between items-center text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 p-4 rounded-lg">
        <p>• Showing {filteredLedger.length} transactions</p>
        <p>• Net Project Value: {formatCurrency(ledgerData.summary?.net_balance || 0)}</p>
      </div>

      {isContractModalOpen && (
        <VendorContractModal 
          projectId={project.id} 
          vendors={vendors} 
          existingContracts={(ledgerData.vendor_summary || []).filter(
            (v) => v.source_type !== "scope" && !String(v.vendor_id || "").startsWith("scope:")
          )}
          onClose={() => {
            setIsContractModalOpen(false);
            fetchLedger();
          }} 
        />
      )}

      {isWorkModalOpen && (
        <AdditionalWorkModal 
          projectId={project.id}
          work={editingWork}
          onClose={() => {
            setIsWorkModalOpen(false);
            setEditingWork(null);
          }}
          onSuccess={() => {
            setIsWorkModalOpen(false);
            setEditingWork(null);
            fetchAdditionalWorks();
            fetchLedger();
          }}
        />
      )}

      {hideAction && (
        <HideProjectsDialog
          mode={hideAction}
          projectIds={[project.id]}
          onClose={() => setHideAction(null)}
          onDone={() => {
            setHideAction(null);
            onUpdate?.();
            onBack?.();
          }}
        />
      )}
    </div>
  );
};

const VendorContractModal = ({ projectId, vendors, existingContracts, onClose }) => {
  const [formData, setFormData] = useState({
    vendor_id: "",
    contract_amount: "",
    description: ""
  });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await axios.post(`${API}/vendor-contracts`, {
        ...formData,
        project_id: projectId,
        contract_amount: parseFloat(formData.contract_amount)
      });
      toast.success("Contract added successfully");
      onClose();
    } catch (err) {
      toast.error("Failed to add contract");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden">
        <div className="p-6 border-b flex justify-between items-center">
          <h3 className="text-lg font-bold text-gray-900">Manage Vendor Contract</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Select Vendor</label>
            <select 
              required
              value={formData.vendor_id}
              onChange={(e) => setFormData({...formData, vendor_id: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
            >
              <option value="">Select a vendor</option>
              {vendors.map(v => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Contract Amount (₹)</label>
            <input 
              type="number" 
              required
              value={formData.contract_amount}
              onChange={(e) => setFormData({...formData, contract_amount: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
              placeholder="0.00"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Work Description / Notes</label>
            <textarea 
              rows="3"
              value={formData.description}
              onChange={(e) => setFormData({...formData, description: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
              placeholder="e.g. Electrical work for 2nd floor"
            />
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={onClose} className="px-4 py-2 border rounded-lg text-sm font-medium">Cancel</button>
            <button 
              type="submit" 
              disabled={loading}
              className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-950 disabled:opacity-50"
            >
              {loading ? 'Saving...' : 'Add Contract'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const AdditionalWorkModal = ({ projectId, work, onClose, onSuccess }) => {
  const [formData, setFormData] = useState({
    title: "",
    amount: "",
    date: new Date().toISOString().substring(0, 10),
    description: ""
  });
  const [variationType, setVariationType] = useState("ADDITION"); // ADDITION or DEDUCTION
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (work) {
      const isNeg = work.amount < 0;
      setFormData({
        title: work.title,
        amount: Math.abs(work.amount).toString(),
        date: new Date(work.date).toISOString().substring(0, 10),
        description: work.description || ""
      });
      setVariationType(isNeg ? "DEDUCTION" : "ADDITION");
    }
  }, [work]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const amountVal = parseFloat(formData.amount);
      const finalAmount = variationType === "DEDUCTION" ? -amountVal : amountVal;
      const payload = {
        ...formData,
        project_id: projectId,
        amount: finalAmount,
        date: new Date(formData.date).toISOString()
      };
      
      if (work) {
        await axios.put(`${API}/additional-work/${work.id}`, payload);
        toast.success("Additional work item updated successfully");
      } else {
        await axios.post(`${API}/additional-work`, payload);
        toast.success("Additional work item added successfully");
      }
      onSuccess();
    } catch (err) {
      toast.error("Failed to save additional work item");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden">
        <div className="p-6 border-b flex justify-between items-center">
          <h3 className="text-lg font-bold text-gray-900">{work ? "Edit Additional Work" : "Add Additional Work"}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Title / Scope Name</label>
            <input 
              type="text"
              required
              value={formData.title}
              onChange={(e) => setFormData({...formData, title: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
              placeholder="e.g. Extra ACP Sheet Work"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Variation Type</label>
            <div className="flex gap-4">
              <label className="flex items-center space-x-2 cursor-pointer">
                <input 
                  type="radio" 
                  name="variationType" 
                  value="ADDITION" 
                  checked={variationType === "ADDITION"}
                  onChange={() => setVariationType("ADDITION")}
                  className="text-slate-900 focus:ring-slate-700" 
                />
                <span className="text-sm font-medium text-gray-700">Scope Addition (+)</span>
              </label>
              <label className="flex items-center space-x-2 cursor-pointer">
                <input 
                  type="radio" 
                  name="variationType" 
                  value="DEDUCTION" 
                  checked={variationType === "DEDUCTION"}
                  onChange={() => setVariationType("DEDUCTION")}
                  className="text-slate-900 focus:ring-slate-700" 
                />
                <span className="text-sm font-medium text-gray-700 text-red-600">Scope Deduction (-)</span>
              </label>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Amount (₹)</label>
            <input 
              type="number" 
              required
              value={formData.amount}
              onChange={(e) => setFormData({...formData, amount: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
              placeholder="0.00"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Date</label>
            <input 
              type="date"
              required
              value={formData.date}
              onChange={(e) => setFormData({...formData, date: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description / Remarks</label>
            <textarea 
              rows="3"
              value={formData.description}
              onChange={(e) => setFormData({...formData, description: e.target.value})}
              className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-slate-700 outline-none"
              placeholder="Provide extra details of the scope variation..."
            />
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={onClose} className="px-4 py-2 border rounded-lg text-sm font-medium">Cancel</button>
            <button 
              type="submit" 
              disabled={loading}
              className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-950 disabled:opacity-50"
            >
              {loading ? 'Saving...' : work ? 'Update Work' : 'Add Work'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ProjectLedger;
