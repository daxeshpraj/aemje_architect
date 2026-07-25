import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X, Plus, Trash2, Download, RefreshCcw, FileSpreadsheet, FileText, Search, Calendar, Filter, Pencil } from "lucide-react";
import StaffTransactionModal from "./StaffTransactionModal";
import ImportModal from "./ImportModal";
import { generateStaffSalaryReceiptPDF, generateStaffLedgerPDF } from "../utils/pdfGenerator";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const StaffLedgerModal = ({ staff, onClose, salaryOnly = false }) => {
  const [ledger, setLedger] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);

  // Filters
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [projectId, setProjectId] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");

  const isPartner = staff.staff_type === "PARTNER" || staff.staff_type === "Partner";

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [ledgerRes, txRes, projRes] = await Promise.all([
        axios.get(`${API}/staff/${staff.id}/ledger`),
        axios.get(`${API}/staff-transactions?staff_id=${staff.id}`),
        axios.get(`${API}/projects`),
      ]);
      setLedger(ledgerRes.data);
      setTransactions(txRes.data);
      setProjects(projRes.data);
    } catch (error) {
      toast.error("Failed to load ledger");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTx = async (id) => {
    if (!window.confirm("Delete this transaction?")) return;
    try {
      await axios.delete(`${API}/staff-transactions/${id}`);
      toast.success("Transaction deleted");
      fetchData();
    } catch (error) {
      toast.error("Failed to delete");
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!window.confirm(`Delete ${selectedIds.length} selected transactions?`)) return;
    try {
      setLoading(true);
      await axios.post(`${API}/staff-transactions/bulk-delete`, selectedIds);
      toast.success(`${selectedIds.length} transactions deleted`);
      setSelectedIds([]);
      fetchData();
    } catch (error) {
      toast.error("Failed to delete selected transactions");
    } finally {
      setLoading(false);
    }
  };

  const handleExportPDF = (selectionOnly = false) => {
    // Sort transactions by date (ascending) to calculate running balance correctly
    const sortedTx = [...displayTx].sort((a, b) => new Date(a.transaction_date) - new Date(b.transaction_date));
    
    const txToExport = selectionOnly
      ? sortedTx.filter(tx => selectedIds.includes(tx.id))
      : sortedTx;

    let runningBalance = 0;
    const enrichedTx = txToExport.map(tx => {
      const type = tx.transaction_type.toUpperCase();
      let received = 0;
      let spent = 0;
      
      if (type === "ADVANCE" || type === "SALARY" || type === "PROFIT_SHARE") {
        received = tx.amount;
        runningBalance += received;
      } else if (type === "EXPENSE" || type === "SETTLEMENT") {
        spent = tx.amount;
        runningBalance -= spent;
      }

      return {
        ...tx,
        received,
        spent,
        balance: runningBalance,
        project_name: getProjectName(tx.project_id)
      };
    });

    const filteredLedger = {
      ...ledger,
      current_balance: runningBalance,
      total_advance: dynamicTotals.advance,
      total_expense: dynamicTotals.expense,
      total_settlement: dynamicTotals.settlement,
      total_salary: dynamicTotals.salary,
      total_profit_share: dynamicTotals.profit_share
    };

    generateStaffLedgerPDF(staff, filteredLedger, enrichedTx);
    toast.success(selectionOnly ? "Selected transactions exported" : "Full ledger exported");
    if (selectionOnly) setSelectedIds([]);
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === displayTx.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(displayTx.map(tx => tx.id));
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const handleTxClose = () => {
    setIsTxModalOpen(false);
    setEditingTx(null);
    fetchData();
  };

  const formatCurrency = (amount) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount || 0);
  const formatDate = (dateStr) =>
    new Date(dateStr).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  const getTxColor = (type) => {
    switch (type) {
      case "ADVANCE": return "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300";
      case "EXPENSE": return "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300";
      case "SALARY": return "bg-slate-100 text-slate-800 dark:bg-slate-900/30 dark:text-slate-300";
      case "SETTLEMENT": return "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300";
      case "PROFIT_SHARE": return "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300";
      default: return "bg-gray-100 text-gray-800";
    }
  };

  const getProjectName = (id) => projects.find(p => p.id === id)?.name || "-";

  // Filter transactions
  let displayTx = transactions.filter(tx => {
    const matchesProject = projectId === "all" || tx.project_id === projectId;
    const matchesType = typeFilter === "all" || tx.transaction_type === typeFilter;
    const matchesSearch = !searchTerm || 
      (tx.description && tx.description.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (tx.paid_by && tx.paid_by.toLowerCase().includes(searchTerm.toLowerCase()));
    
    let matchesDate = true;
    if (startDate) matchesDate = matchesDate && new Date(tx.transaction_date) >= new Date(startDate);
    if (endDate) matchesDate = matchesDate && new Date(tx.transaction_date) <= new Date(endDate);
    
    return matchesProject && matchesType && matchesSearch && matchesDate;
  });

  if (!isPartner) {
    displayTx = displayTx.filter(t => t.transaction_type !== "PROFIT_SHARE" && t.transaction_type !== "Profit Share");
  }

  if (salaryOnly) {
    displayTx = displayTx.filter(t => t.transaction_type === "SALARY" || t.transaction_type === "Salary");
  }

  // Calculate Dynamic Totals based on filtered transactions
  const dynamicTotals = displayTx.reduce((acc, tx) => {
    const type = tx.transaction_type.toUpperCase();
    if (type === "ADVANCE") acc.advance += tx.amount;
    else if (type === "EXPENSE") acc.expense += tx.amount;
    else if (type === "SETTLEMENT") acc.settlement += tx.amount;
    else if (type === "SALARY") acc.salary += tx.amount;
    else if (type === "PROFIT_SHARE") acc.profit_share += tx.amount;
    return acc;
  }, { advance: 0, expense: 0, settlement: 0, salary: 0, profit_share: 0 });

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-900 rounded-lg shadow-xl max-w-5xl w-full max-h-[95vh] overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b border-gray-200 dark:border-gray-800 sticky top-0 bg-white dark:bg-gray-900 z-10">
          <div>
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">
              {staff.name} - {salaryOnly ? "Salary Ledger" : isPartner ? "Partner Ledger" : "Employee Ledger"}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {staff.designation || staff.staff_type}
              <span className={`ml-2 px-2 py-0.5 text-xs rounded-full ${isPartner ? "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300"
                : "bg-slate-100 text-slate-800 dark:bg-slate-900/30 dark:text-slate-300"
                }`}>{staff.staff_type}</span>
            </p>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={fetchData}
              disabled={loading}
              className="p-2 text-gray-500 hover:text-slate-900 dark:hover:text-slate-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors disabled:opacity-50"
              title="Refresh Ledger"
            >
              <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {selectedIds.length > 0 ? (
              <>
                <button
                  onClick={() => handleExportPDF(true)}
                  className="bg-white dark:bg-gray-900 border border-slate-200 text-slate-900 px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center space-x-1 text-sm font-semibold"
                >
                  <Download className="w-4 h-4" /><span>PDF ({selectedIds.length})</span>
                </button>
                <button
                  onClick={handleBulkDelete}
                  className="bg-red-600 text-white px-3 py-2 rounded-lg hover:bg-red-700 flex items-center space-x-1 text-sm font-semibold shadow-lg shadow-red-700/20"
                >
                  <Trash2 className="w-4 h-4" /><span>Delete ({selectedIds.length})</span>
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => handleExportPDF(false)}
                  className="bg-white dark:bg-gray-900 border border-red-200 text-red-600 px-3 py-2 rounded-lg hover:bg-red-50 flex items-center space-x-1 text-sm font-semibold"
                >
                  <FileText className="w-4 h-4" /><span>PDF Report</span>
                </button>
                {isPartner && (
                  <button
                    onClick={() => setIsImportModalOpen(true)}
                    className="bg-green-600 text-white px-3 py-2 rounded-lg hover:bg-green-700 flex items-center space-x-1 text-sm"
                  >
                    <FileSpreadsheet className="w-4 h-4" /><span>Import Excel</span>
                  </button>
                )}
              </>
            )}
            <button
              onClick={() => setIsTxModalOpen(true)}
              className="bg-slate-900 text-white px-3 py-2 rounded-lg hover:bg-slate-950 flex items-center space-x-1 text-sm"
            >
              <Plus className="w-4 h-4" /><span>Add Transaction</span>
            </button>
            <button onClick={onClose}><X className="w-6 h-6" /></button>
          </div>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-slate-900"></div>
            </div>
          ) : ledger ? (
            <div className="space-y-6">
               {/* Filters */}
               <div className="flex flex-wrap items-center gap-4 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-100 dark:border-gray-800">
                  <div className="flex items-center gap-2 text-sm text-gray-500 font-medium">
                    <Filter className="w-4 h-4" /> Filters:
                  </div>
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Search description or paid by..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full pl-9 pr-4 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
                    />
                  </div>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
                  >
                    <option value="all">All Projects</option>
                    {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
                  >
                    <option value="all">All Types</option>
                    <option value="ADVANCE">Advance</option>
                    <option value="EXPENSE">Expense</option>
                    <option value="SETTLEMENT">Settlement</option>
                    {isPartner && <option value="PROFIT_SHARE">Profit Share</option>}
                  </select>
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-gray-400" />
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
                    />
                    <span className="text-gray-400">-</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
                    />
                  </div>
               </div>

              {/* Summary Cards */}
              {isPartner ? (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                  <div className="bg-orange-50 dark:bg-orange-900/20 rounded-lg p-3 border border-orange-200 dark:border-orange-800">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Total Advance</p>
                    <p className="text-lg font-bold text-orange-700 dark:text-orange-400">{formatCurrency(dynamicTotals.advance)}</p>
                  </div>
                  <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-3 border border-red-200 dark:border-red-800">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Total Expense</p>
                    <p className="text-lg font-bold text-red-700 dark:text-red-400">{formatCurrency(dynamicTotals.expense)}</p>
                  </div>
                  <div className="bg-green-50 dark:bg-green-900/20 rounded-lg p-3 border border-green-200 dark:border-green-800">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Total Settlement</p>
                    <p className="text-lg font-bold text-green-700 dark:text-green-400">{formatCurrency(dynamicTotals.settlement)}</p>
                  </div>
                  <div className="bg-purple-50 dark:bg-purple-900/20 rounded-lg p-3 border border-purple-200 dark:border-purple-800">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Profit Share</p>
                    <p className="text-lg font-bold text-purple-700 dark:text-purple-400">{formatCurrency(dynamicTotals.profit_share)}</p>
                  </div>
                  <div className={`rounded-lg p-3 border ${ledger.current_balance >= 0 ? "bg-slate-50 border-slate-200 dark:bg-slate-900/20 dark:border-slate-800"
                    : "bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800"
                    }`}>
                    <p className="text-xs text-gray-600 dark:text-gray-400">Current Balance</p>
                    <p className={`text-lg font-bold ${dynamicTotals.advance - dynamicTotals.expense - dynamicTotals.settlement + dynamicTotals.salary + dynamicTotals.profit_share >= 0 ? "text-slate-950 dark:text-slate-500" : "text-red-700 dark:text-red-400"}`}>
                      {formatCurrency(dynamicTotals.advance - dynamicTotals.expense - dynamicTotals.settlement + dynamicTotals.salary + dynamicTotals.profit_share)}
                    </p>
                  </div>
                </div>
              ) : (
                // EMPLOYEE: Simplified view - Focus on Salary only
                <div className={`grid gap-4 ${salaryOnly ? "grid-cols-1 md:grid-cols-3" : "grid-cols-1 md:grid-cols-2 lg:grid-cols-4"}`}>
                  <div className="bg-slate-50 dark:bg-slate-900/20 rounded-lg p-4 border border-slate-200 dark:border-slate-800">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Monthly Salary</p>
                    <p className="text-xl font-bold text-slate-950 dark:text-slate-500">{formatCurrency(staff.monthly_salary)}</p>
                  </div>
                  <div className="bg-green-50 dark:bg-green-900/20 rounded-lg p-4 border border-green-200 dark:border-green-800">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Total Salary Paid</p>
                    <p className="text-xl font-bold text-green-700 dark:text-green-400">{formatCurrency(dynamicTotals.salary)}</p>
                  </div>
                  <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-gray-200 dark:border-gray-700">
                    <p className="text-xs text-gray-600 dark:text-gray-400">Payments Count</p>
                    <p className="text-xl font-bold text-gray-900 dark:text-white">
                      {displayTx.filter(t => t.transaction_type === "SALARY" || t.transaction_type === "Salary").length}
                    </p>
                  </div>
                  {!salaryOnly && (
                    <div className={`rounded-lg p-4 border ${ledger.current_balance >= 0 ? "bg-slate-50 border-slate-200 dark:bg-slate-900/20 dark:border-slate-800"
                      : "bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800"
                      }`}>
                      <p className="text-xs text-gray-600 dark:text-gray-400">Current Adv/Exp Balance</p>
                      <p className={`text-xl font-bold ${dynamicTotals.advance - dynamicTotals.expense >= 0 ? "text-slate-950 dark:text-slate-500" : "text-red-700 dark:text-red-400"}`}>
                        {formatCurrency(dynamicTotals.advance - dynamicTotals.expense)}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Transactions Table */}
              <div>
                <h3 className="font-semibold text-gray-900 dark:text-white mb-3">
                  {isPartner ? "Transaction History" : "Salary & Payment History"}
                </h3>
                {displayTx.length > 0 ? (
                  <div className="overflow-x-auto border border-gray-200 dark:border-gray-800 rounded-lg">
                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                      <thead className="bg-gray-50 dark:bg-gray-800">
                        <tr>
                          <th className="px-4 py-2 text-left">
                            <input
                              type="checkbox"
                              checked={displayTx.length > 0 && selectedIds.length === displayTx.length}
                              onChange={toggleSelectAll}
                              className="rounded border-gray-300 text-slate-900 focus:ring-slate-900"
                            />
                          </th>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Date</th>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Type</th>
                          {isPartner && <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Project</th>}
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Paid By</th>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Description</th>
                          <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Amount</th>
                          <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Action</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-800">
                        {displayTx.map((tx) => (
                          <tr key={tx.id} className={`hover:bg-gray-50 dark:hover:bg-gray-800 ${selectedIds.includes(tx.id) ? 'bg-slate-50 dark:bg-slate-900/40' : ''}`}>
                            <td className="px-4 py-2">
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(tx.id)}
                                onChange={() => toggleSelect(tx.id)}
                                className="rounded border-gray-300 text-slate-900 focus:ring-slate-900"
                              />
                            </td>
                            <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300">{formatDate(tx.transaction_date)}</td>
                            <td className="px-4 py-2 text-sm">
                              <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${getTxColor(tx.transaction_type)}`}>
                                {tx.transaction_type}
                                {(tx.transaction_type === "SALARY" || tx.transaction_type === "Salary") && tx.is_advance && " (Advance)"}
                              </span>
                            </td>
                            {isPartner && <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300">{getProjectName(tx.project_id)}</td>}
                            <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300 font-medium">{tx.paid_by || "-"}</td>
                            <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300">{tx.description || "-"}</td>
                            <td className="px-4 py-2 text-sm text-right font-semibold text-gray-900 dark:text-white">
                              {formatCurrency(tx.amount)}
                            </td>
                            <td className="px-4 py-2 text-right">
                              <div className="flex justify-end items-center space-x-2">
                                {(tx.transaction_type === "SALARY" || tx.transaction_type === "Salary") && (
                                  <button
                                    onClick={() => generateStaffSalaryReceiptPDF(tx, staff)}
                                    className="text-slate-900 hover:text-slate-900 p-1 rounded-full hover:bg-slate-50 transition-colors"
                                    title="Download Receipt"
                                  >
                                    <Download className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  onClick={() => setEditingTx(tx)}
                                  className="text-blue-600 hover:text-blue-900 p-1 rounded-full hover:bg-blue-50 transition-colors"
                                  title="Edit Transaction"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button onClick={() => handleDeleteTx(tx.id)} className="text-red-600 hover:text-red-900 p-1 rounded-full hover:bg-red-50 transition-colors">
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-center py-8 text-gray-500 dark:text-gray-400">No transactions yet</p>
                )}
              </div>
            </div>
          ) : null}
        </div>

        {(isTxModalOpen || editingTx) && (
          <StaffTransactionModal
            staff={staff}
            projects={projects}
            salaryOnly={salaryOnly}
            transaction={editingTx}
            onClose={handleTxClose}
          />
        )}
        <ImportModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          entityType="partner-advance"
          staff_id={staff.id}
          onImportSuccess={fetchData}
        />
      </div>
    </div>
  );
};

export default StaffLedgerModal;
