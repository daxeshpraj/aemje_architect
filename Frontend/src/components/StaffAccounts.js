import React, { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { ArrowLeft, Search, X, Calendar, Filter, FileText, ChevronDown, ChevronRight } from "lucide-react";
import { generateConsolidatedSalaryPDF, generateDetailedStaffSalaryPDF } from "../utils/pdfGenerator";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const StaffAccounts = ({ onBack, canGoBack, staffTypeFilter = "all" }) => {
  const [transactions, setTransactions] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [projects, setProjects] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filter States
  const [searchTerm, setSearchTerm] = useState("");
  const [nameFilter, setNameFilter] = useState("");
  const [filterStaff, setFilterStaff] = useState("all");
  const [filterType, setFilterType] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [expandedStaffId, setExpandedStaffId] = useState(null);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [txRes, staffRes, projRes, designationsRes] = await Promise.all([
        axios.get(`${API}/staff-transactions`),
        axios.get(`${API}/staff`),
        axios.get(`${API}/projects`),
        axios.get(`${API}/masters/designations`),
      ]);
      const allTxs = txRes.data;
      const allStaff = staffRes.data;
      const allDesignations = designationsRes.data;
      
      setDesignations(allDesignations);
      
      const filteredStaff = staffTypeFilter === "all" ? allStaff : allStaff.filter(s => s.staff_type === staffTypeFilter || s.staff_type === staffTypeFilter.toUpperCase());
      let filteredTxs = staffTypeFilter === "all" ? allTxs : allTxs.filter(t => {
        const staff = allStaff.find(s => s.id === t.staff_id);
        return staff && (staff.staff_type === staffTypeFilter || staff.staff_type === staffTypeFilter.toUpperCase());
      });

      if (staffTypeFilter.toLowerCase() === 'employee') {
        filteredTxs = filteredTxs.filter(t => t.transaction_type === "SALARY" || t.transaction_type === "Salary");
      }

      setTransactions(filteredTxs);
      setStaffList(filteredStaff);
      setProjects(projRes.data);
    } catch (error) {
      toast.error("Failed to load data");
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (amount) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount || 0);
  const formatDate = (dateStr) =>
    new Date(dateStr).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  const getStaffName = (id) => staffList.find((s) => s.id === id)?.name || "Unknown";
  const getProjectName = (id) => projects.find((p) => p.id === id)?.name || "-";

  const getTxColor = (type) => {
    switch (type) {
      case "ADVANCE": return "bg-orange-100 text-orange-800";
      case "EXPENSE": return "bg-red-100 text-red-800";
      case "SALARY": return "bg-slate-100 text-slate-800";
      case "SETTLEMENT": return "bg-green-100 text-green-800";
      case "PROFIT_SHARE": return "bg-purple-100 text-purple-800";
      default: return "bg-gray-100 text-gray-800";
    }
  };

  const filtered = transactions.filter((t) => {
    const matchesSearch = t.description?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStaff = filterStaff === "all" || t.staff_id === filterStaff;
    const matchesType = filterType === "all" || t.transaction_type === filterType || t.transaction_type === filterType.toUpperCase();

    let matchesDate = true;
    if (startDate) matchesDate = matchesDate && new Date(t.transaction_date) >= new Date(startDate);
    if (endDate) matchesDate = matchesDate && new Date(t.transaction_date) <= new Date(endDate);

    return matchesSearch && matchesStaff && matchesType && matchesDate;
  });

  const clearFilters = () => {
    setSearchTerm("");
    setNameFilter("");
    setFilterStaff("all");
    setFilterType("all");
    setStartDate("");
    setEndDate("");
  };

  // Compute staff-wise summary with filters
  const summary = staffList
    .filter(s => {
      if (staffTypeFilter.toUpperCase() === 'EMPLOYEE') return s.staff_type !== 'PARTNER';
      if (staffTypeFilter.toUpperCase() === 'PARTNER') return s.staff_type === 'PARTNER';
      return true;
    })
    .filter(s => !nameFilter || s.name.toLowerCase().includes(nameFilter.toLowerCase()))
    .map((staff) => {
      const staffTx = transactions.filter((t) => t.staff_id === staff.id);
      
      const filterByDate = (txs) => txs.filter(t => {
        let matchesDate = true;
        if (startDate) matchesDate = matchesDate && new Date(t.transaction_date) >= new Date(startDate);
        if (endDate) matchesDate = matchesDate && new Date(t.transaction_date) <= new Date(endDate);
        return matchesDate;
      });

      const adv = filterByDate(staffTx.filter((t) => t.transaction_type === "ADVANCE" || t.transaction_type === "Advance")).reduce((s, t) => s + t.amount, 0);
      const exp = filterByDate(staffTx.filter((t) => t.transaction_type === "EXPENSE" || t.transaction_type === "Expense")).reduce((s, t) => s + t.amount, 0);
      const sett = filterByDate(staffTx.filter((t) => t.transaction_type === "SETTLEMENT" || t.transaction_type === "Settlement")).reduce((s, t) => s + t.amount, 0);
      const profit = filterByDate(staffTx.filter((t) => t.transaction_type === "PROFIT_SHARE" || t.transaction_type === "Profit Share")).reduce((s, t) => s + t.amount, 0);
      const sal = filterByDate(staffTx.filter((t) => t.transaction_type === "SALARY" || t.transaction_type === "Salary")).reduce((s, t) => s + t.amount, 0);
      
      return {
        ...staff,
        advance: adv,
        expense: exp,
        settlement: sett,
        profit_share: profit,
        salary: sal,
        balance: adv + profit - exp - sett,
      };
    }).filter((s) => {
      if (staffTypeFilter.toLowerCase() === 'employee') return s.salary > 0 || s.monthly_salary > 0;
      return s.advance > 0 || s.expense > 0 || s.salary > 0 || s.settlement > 0 || s.profit_share > 0;
    });

  const isEmployeeView = staffTypeFilter.toLowerCase() === 'employee';

  return (
    <div className="space-y-6" data-testid="staff-accounts-page">
      <div className="flex items-center space-x-4">
        {canGoBack && (
          <button
            onClick={onBack}
            className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors text-gray-600 dark:text-gray-400"
            title="Go Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {staffTypeFilter.toUpperCase() === 'PARTNER' ? 'Partner Accounts Ledger' : 'Staff Accounts Ledger'}
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">All staff financial transactions across the business</p>
        </div>
        {staffTypeFilter.toUpperCase() === "EMPLOYEE" && (
          <button
            onClick={() => {
              const period = (startDate && endDate) ? `${startDate} to ${endDate}` : "All Time";
              generateConsolidatedSalaryPDF(
                summary.filter(s => s.salary > 0).map(s => ({
                  name: s.name,
                  designation: designations.find(d => d.id === s.designation_id)?.name || "-",
                  monthly_salary: s.monthly_salary,
                  amount: s.salary
                })),
                period
              );
            }}
            className="flex items-center space-x-2 bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-950 ml-auto"
          >
            <FileText className="w-4 h-4" />
            <span>Export Consolidated Salary</span>
          </button>
        )}
      </div>

      {/* Summary Section */}
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 bg-gray-50/50">
          <h2 className="text-lg font-semibold text-gray-900">
            {isEmployeeView ? "Employee Salary Master Ledger" : "Staff Balance Summary"}
          </h2>
        </div>

        {isEmployeeView && (
          <div className="p-4 border-b border-gray-200 bg-gray-50/30 flex flex-wrap items-center gap-4">
            <div className="flex-1 min-w-[250px] relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Filter by Name..."
                value={nameFilter}
                onChange={(e) => setNameFilter(e.target.value)}
                className="w-full pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div className="flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-gray-400" />
              <div className="flex items-center space-x-2">
                <input
                  type="date"
                  title="Start Date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm"
                />
                <span className="text-gray-400 text-sm">to</span>
                <input
                  type="date"
                  title="End Date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm"
                />
              </div>
            </div>
            {(nameFilter || startDate || endDate) && (
              <button onClick={clearFilters} className="text-sm text-red-600 hover:text-red-700 font-medium px-2 py-1"><X className="w-4 h-4 inline" /> Clear</button>
            )}
          </div>
        )}

        <div className="overflow-x-auto max-h-[450px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200">
          {summary.length > 0 ? (
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0 z-10 shadow-sm">
                <tr>
                  <th className="px-4 py-3 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider">Name</th>
                  <th className="px-4 py-3 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider">Designation</th>
                  {isEmployeeView ? (
                    <>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Monthly Salary</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Total Paid</th>
                    </>
                  ) : (
                    <>
                      <th className="px-4 py-3 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider">Type</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Adv Taken</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Expenses</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Settled</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Profit Shr</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Salary</th>
                      <th className="px-4 py-3 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider">Balance</th>
                    </>
                  )}
                  <th className="px-4 py-3 text-center text-[10px] font-bold text-gray-500 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {summary.map((s) => {
                  const isExpanded = expandedStaffId === s.id;
                  const staffRecords = transactions.filter(t => t.staff_id === s.id && (
                    !searchTerm || t.description?.toLowerCase().includes(searchTerm.toLowerCase())
                  ) && (
                    !startDate || new Date(t.transaction_date) >= new Date(startDate)
                  ) && (
                    !endDate || new Date(t.transaction_date) <= new Date(endDate)
                  ));

                  return (
                    <React.Fragment key={s.id}>
                      <tr 
                        className={`hover:bg-gray-50 cursor-pointer transition-colors ${isExpanded ? 'bg-slate-50 shadow-inner' : ''}`}
                        onClick={() => setExpandedStaffId(isExpanded ? null : s.id)}
                      >
                        <td className="px-4 py-3 text-sm font-bold text-gray-900 flex items-center gap-2">
                          {isEmployeeView && (isExpanded ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />)}
                          {s.name}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-500 font-medium">
                          {designations.find(d => d.id === s.designation_id)?.name || "-"}
                        </td>
                        {isEmployeeView ? (
                          <>
                            <td className="px-4 py-3 text-sm text-right text-slate-600 font-medium">{formatCurrency(s.monthly_salary)}</td>
                            <td className="px-4 py-3 text-sm text-right font-black text-green-600">{formatCurrency(s.salary)}</td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-2 text-sm">
                              <span className={`px-2 py-0.5 text-xs rounded-full ${s.staff_type === "PARTNER" ? "bg-purple-100 text-purple-800" : "bg-slate-100 text-slate-800"
                                }`}>{s.staff_type}</span>
                            </td>
                            <td className="px-4 py-2 text-sm text-right text-orange-600">{formatCurrency(s.advance)}</td>
                            <td className="px-4 py-2 text-sm text-right text-red-600">{formatCurrency(s.expense)}</td>
                            <td className="px-4 py-2 text-sm text-right text-green-600">{formatCurrency(s.settlement)}</td>
                            <td className="px-4 py-2 text-sm text-right text-purple-600">{formatCurrency(s.profit_share)}</td>
                            <td className="px-4 py-2 text-sm text-right text-slate-900">{formatCurrency(s.salary)}</td>
                            <td className={`px-4 py-2 text-sm text-right font-bold ${s.balance >= 0 ? "text-slate-950" : "text-red-700"
                              }`}>{formatCurrency(s.balance)}</td>
                          </>
                        )}
                        <td className="px-4 py-3 text-center">
                          <button
                            onClick={(e) => {
                          e.stopPropagation();
                          const period = (startDate && endDate) ? `${startDate} to ${endDate}` : "All Time";
                          if (isEmployeeView) {
                            generateDetailedStaffSalaryPDF(
                              {
                                name: s.name,
                                designation: designations.find(d => d.id === s.designation_id)?.name || "-",
                                monthly_salary: s.monthly_salary
                              },
                              staffRecords.map(r => ({
                                ...r,
                                project_name: projects.find(p => p.id === r.project_id)?.name
                              })),
                              period
                            );
                          } else {
                            generateConsolidatedSalaryPDF(
                              [{
                                name: s.name,
                                designation: designations.find(d => d.id === s.designation_id)?.name || "-",
                                monthly_salary: s.monthly_salary,
                                amount: s.salary
                              }],
                              period
                            );
                          }
                        }}
                            className="p-1.5 bg-slate-100 text-slate-700 hover:bg-slate-900 hover:text-white rounded-lg transition-all"
                            title="Download Salary Ledger"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                      {isExpanded && isEmployeeView && (
                        <tr className="bg-white">
                          <td colSpan="5" className="px-6 py-4">
                            <div className="rounded-xl border-2 border-slate-100 overflow-hidden shadow-sm">
                              <table className="min-w-full divide-y divide-gray-100">
                                <thead className="bg-slate-50">
                                  <tr>
                                    <th className="px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Payment Date</th>
                                    <th className="px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Project</th>
                                    <th className="px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Description</th>
                                    <th className="px-4 py-2 text-right text-[10px] font-bold text-slate-400 uppercase tracking-wider">Amount</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-50 bg-white">
                                  {staffRecords.length > 0 ? staffRecords.map(record => (
                                    <tr key={record.id} className="hover:bg-slate-50/50">
                                      <td className="px-4 py-2 text-sm text-gray-600">{formatDate(record.transaction_date)}</td>
                                      <td className="px-4 py-2 text-sm text-gray-500 italic">{getProjectName(record.project_id)}</td>
                                      <td className="px-4 py-2 text-sm text-gray-600 font-medium">{record.description || "-"}</td>
                                      <td className="px-4 py-2 text-sm text-right font-bold text-slate-900">{formatCurrency(record.amount)}</td>
                                    </tr>
                                  )) : (
                                    <tr><td colSpan="4" className="px-4 py-8 text-center text-gray-400 text-sm">No records found for the selected filters</td></tr>
                                  )}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-12 text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-slate-50 mb-4">
                <Search className="w-6 h-6 text-slate-300" />
              </div>
              <h3 className="text-sm font-medium text-slate-900">No staff found</h3>
              <p className="text-xs text-slate-500 mt-1">Try adjusting your name filter or date range.</p>
              <button 
                onClick={clearFilters}
                className="mt-4 text-xs font-bold text-slate-900 hover:text-slate-950 underline underline-offset-4"
              >
                Clear all filters
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Merged Transaction Section - Only for Non-Employee View */}
      {!isEmployeeView && (
        <div className="bg-white dark:bg-gray-900 rounded-lg shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
          <div className="p-4 border-b border-gray-200 dark:border-gray-800 bg-gray-50/30">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex-1 min-w-[250px] relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search in descriptions..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-slate-700"
                />
              </div>

              <div className="flex items-center space-x-2">
                <Filter className="w-4 h-4 text-gray-400" />
                <select value={filterStaff} onChange={(e) => setFilterStaff(e.target.value)} className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-slate-700 min-w-[140px]">
                  <option value="all">All Staff</option>
                  {staffList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-slate-700 min-w-[140px]">
                <option value="all">All Types</option>
                <option value="ADVANCE">Advance</option>
                <option value="EXPENSE">Expense</option>
                <option value="SALARY">Salary</option>
                <option value="SETTLEMENT">Settlement</option>
                <option value="PROFIT_SHARE">Profit Share</option>
              </select>

              <div className="flex items-center space-x-2">
                <Calendar className="w-4 h-4 text-gray-400" />
                <div className="flex items-center space-x-2">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white"
                  />
                  <span className="text-gray-400 text-sm">to</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              {(searchTerm || filterStaff !== "all" || filterType !== "all" || startDate || endDate) && (
                <button
                  onClick={clearFilters}
                  className="flex items-center space-x-1 text-sm text-red-600 hover:text-red-700 font-medium px-2 py-1 ml-auto"
                >
                  <X className="w-4 h-4" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900"></div>
            </div>
          ) : filtered.length > 0 ? (
            <div className="overflow-x-auto max-h-[600px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                <thead className="bg-gray-50 dark:bg-gray-800 sticky top-0 z-10 shadow-sm">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Date</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Staff</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Type</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Project</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Description</th>
                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Amount</th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-800">
                  {filtered.map((tx) => (
                    <tr key={tx.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{formatDate(tx.transaction_date)}</td>
                      <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-white">{getStaffName(tx.staff_id)}</td>
                      <td className="px-4 py-3 text-sm">
                        <span className={`px-2 py-0.5 text-xs rounded-full ${getTxColor(tx.transaction_type)}`}>
                          {tx.transaction_type}
                          {(tx.transaction_type === "SALARY" || tx.transaction_type === "Salary") && tx.is_advance && " (Advance)"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{getProjectName(tx.project_id)}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 max-w-xs truncate">{tx.description || "-"}</td>
                      <td className="px-4 py-3 text-sm text-right font-semibold text-gray-900 dark:text-white">{formatCurrency(tx.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-12 text-center">
              <p className="text-gray-500 dark:text-gray-400">
                {transactions.length === 0 ? "No salary payments yet" : "No payments match your filters"}
              </p>
              {transactions.length > 0 && (
                <button onClick={clearFilters} className="text-slate-900 hover:text-slate-950 font-medium mt-2">Clear all filters</button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default StaffAccounts;
