import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Plus, Search, Calendar, X, ArrowLeft, HandCoins, User, BookOpen, Pencil, Trash2, Filter, Download, RefreshCcw, FileText, Upload, UserPlus } from 'lucide-react';
import StaffTransactionModal from './StaffTransactionModal';
import ImportModal from './ImportModal';
import { generateStaffLedgerPDF } from '../utils/pdfGenerator';

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const StaffTransactions = ({ onUpdate, onBack, canGoBack, ledgerType = "BANK", staffTypeFilter = "all", openTarget, onOpenTargetConsumed }) => {
  const [staffList, setStaffList] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStaffForTx, setSelectedStaffForTx] = useState(null);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const pageId = ledgerType === "CASH" ? "staff-cash" : "staff-advances";

  // View State: 'summary', 'ledger', or 'global'
  const [view, setView] = useState(ledgerType === "BANK" || ledgerType === "CASH" ? "global" : "summary");
  const [activeStaffLedger, setActiveStaffLedger] = useState(null);
  const [ledgerData, setLedgerData] = useState({ transactions: [], current_balance: 0 });

  // Filters for summary
  const [searchTerm, setSearchTerm] = useState("");

  // Filters for Ledger
  const [ledgerFilters, setLedgerFilters] = useState({
    startDate: "",
    endDate: "",
    projectId: "all",
    type: "all"
  });
  const [selectedRows, setSelectedRows] = useState([]);

  const [personList, setPersonList] = useState([]);
  const [activePerson, setActivePerson] = useState(null);

  useEffect(() => {
    if (ledgerType === "BANK" || ledgerType === "CASH") {
      fetchPersons();
      fetchGlobalLedger(null); // Initial global load
    } else {
      fetchStaffSummary();
    }
  }, [ledgerType]);

  useEffect(() => {
    if (!openTarget || openTarget.page !== pageId || loading) return;
    if (openTarget.modal === "staff-transaction" && openTarget.id) {
      const tx = (ledgerData.transactions || []).find((t) => t.id === openTarget.id);
      if (tx) {
        setEditingTransaction(tx);
        setSelectedStaffForTx(null);
        setIsModalOpen(true);
      }
      onOpenTargetConsumed?.();
    }
  }, [openTarget, ledgerData, loading, pageId]);

  const fetchPersons = async () => {
    try {
      const res = await axios.get(`${API}/ledger-persons/${ledgerType}`);
      setPersonList(res.data);
    } catch (err) {
      console.error("Failed to fetch persons");
    }
  };

  const fetchGlobalLedger = async (personName = null) => {
    setLoading(true);
    try {
      let url = `${API}/ledger/${ledgerType}`;
      if (personName) url += `?person_name=${encodeURIComponent(personName)}`;
      
      const [projectsRes, globalRes] = await Promise.all([
        axios.get(`${API}/projects`),
        axios.get(url)
      ]);
      setProjects(projectsRes.data);
      setLedgerData(globalRes.data);
      setActivePerson(personName);
      setView('global');
    } catch (err) {
      toast.error("Failed to fetch global ledger");
    } finally {
      setLoading(false);
    }
  };

  const fetchStaffSummary = async () => {
    setLoading(true);
    try {
      const [staffRes, projectsRes, txRes] = await Promise.all([
        axios.get(`${API}/staff`),
        axios.get(`${API}/projects`),
        axios.get(`${API}/staff-transactions?ledger_type=${ledgerType}`)
      ]);

      const staff = staffRes.data;
      const txs = txRes.data;

      const filteredStaff = staffTypeFilter === "all" ? staff : staff.filter(s => s.staff_type === staffTypeFilter);
      const staffWithBalance = filteredStaff.map(s => {
        const staffTxs = txs.filter(t => t.staff_id === s.id);
        const balance = staffTxs.reduce((acc, t) => {
          if (t.transaction_type === 'ADVANCE' || t.transaction_type === 'SALARY' || t.transaction_type === 'PROFIT_SHARE') return acc + t.amount;
          if (t.transaction_type === 'EXPENSE' || t.transaction_type === 'SETTLEMENT') return acc - t.amount;
          return acc;
        }, 0);
        return { ...s, balance };
      });

      setStaffList(staffWithBalance);
      setProjects(projectsRes.data);
    } catch (err) {
      toast.error("Failed to fetch staff data");
    } finally {
      setLoading(false);
    }
  };

  const fetchLedger = async (staff) => {
    setLoading(true);
    try {
      const response = await axios.get(`${API}/staff/${staff.id}/ledger?ledger_type=${ledgerType}`);
      setLedgerData(response.data);
      setActiveStaffLedger(staff);
      setView('ledger');
      setSelectedRows([]);
    } catch (err) {
      toast.error("Failed to fetch ledger");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (txId) => {
    if (window.confirm("Are you sure you want to delete this transaction?")) {
      try {
        await axios.delete(`${API}/staff-transactions/${txId}`);
        toast.success("Transaction deleted");
        if (view === 'global') fetchGlobalLedger(activePerson);
        else fetchLedger(activeStaffLedger);
        onUpdate();
        if (ledgerType === 'BANK' || ledgerType === 'CASH') fetchPersons();
      } catch (err) {
        toast.error("Failed to delete transaction");
      }
    }
  };

  const handleBulkDelete = async () => {
    if (selectedRows.length === 0) return;
    if (!window.confirm(`Delete ${selectedRows.length} selected transactions?`)) return;
    try {
      setLoading(true);
      await axios.post(`${API}/staff-transactions/bulk-delete`, selectedRows);
      toast.success(`${selectedRows.length} transactions deleted`);
      setSelectedRows([]);
      if (view === 'global') fetchGlobalLedger(activePerson);
      else fetchLedger(activeStaffLedger);
      onUpdate();
      if (ledgerType === 'BANK' || ledgerType === 'CASH') fetchPersons();
    } catch (err) {
      toast.error("Failed to delete selected transactions");
    } finally {
      setLoading(false);
    }
  };

  const handleAddPerson = async () => {
    const name = window.prompt("Enter name for new person master:");
    if (!name) return;
    try {
        await axios.post(`${API}/person-master`, { name, ledger_type: ledgerType });
        toast.success("Person added to master");
        fetchPersons();
    } catch (err) {
        toast.error("Failed to add person. Name might already exist.");
    }
  };

  const formatCurrency = (amount) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);

  const getProjectName = (id) => projects.find(p => p.id === id)?.name || "On Account / Office";

  const filteredStaff = staffList.filter(s =>
    s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    s.staff_type.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredLedgerTransactions = ledgerData.transactions.filter(tx => {
    const matchesProject = ledgerFilters.projectId === "all" || tx.project_id === ledgerFilters.projectId;
    const matchesType = ledgerFilters.type === "all" || tx.transaction_type === ledgerFilters.type;
    let matchesDate = true;
    if (ledgerFilters.startDate) matchesDate = matchesDate && new Date(tx.transaction_date) >= new Date(ledgerFilters.startDate);
    if (ledgerFilters.endDate) matchesDate = matchesDate && new Date(tx.transaction_date) <= new Date(ledgerFilters.endDate);
    return matchesProject && matchesType && matchesDate;
  });

  const handleBackToSummary = () => {
    setView('summary');
    setActiveStaffLedger(null);
    fetchStaffSummary();
  };

  const toggleRowSelection = (id) => {
    setSelectedRows(prev =>
      prev.includes(id) ? prev.filter(rowId => rowId !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedRows.length === filteredLedgerTransactions.length) {
      setSelectedRows([]);
    } else {
      setSelectedRows(filteredLedgerTransactions.map(tx => tx.id));
    }
  };

  const handleExportPDF = (selectionOnly = false) => {
    const txToExport = selectionOnly
      ? filteredLedgerTransactions.filter(tx => selectedRows.includes(tx.id))
      : filteredLedgerTransactions;

    const enrichedTx = txToExport.map(tx => ({
      ...tx,
      project_name: tx.project_id ? getProjectName(tx.project_id) : "On Account / Office"
    }));

    generateStaffLedgerPDF(activeStaffLedger || { name: activePerson || `${ledgerType} Note`, staff_type: "Independent" }, ledgerData, enrichedTx);
    toast.success(selectionOnly ? "Selected transactions exported" : "Full ledger exported");
    if (selectionOnly) setSelectedRows([]); // Clear selection after export if user wants
  };

  const renderSidebar = () => {
    if (ledgerType === 'BANK' || ledgerType === 'CASH') {
      return (
        <div className="md:col-span-1 space-y-4">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-4 sticky top-6">
            <div className="flex items-center justify-between mb-4">
               <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest">Person Master</h3>
               <button onClick={handleAddPerson} className="p-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-950 transition-colors" title="Add New Person">
                 <UserPlus className="w-4 h-4" />
               </button>
            </div>
            <div className="relative mb-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search person..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
              />
            </div>
            <div className="space-y-1 max-h-[70vh] overflow-y-auto pr-1">
              <button
                onClick={() => fetchGlobalLedger(null)}
                className={`w-full p-3 flex items-center gap-3 rounded-lg transition-colors text-left ${!activePerson ? 'bg-slate-100 dark:bg-slate-800 text-slate-900' : 'text-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
              >
                <BookOpen className="w-4 h-4" />
                <span className="font-medium text-sm">View Full Ledger</span>
              </button>
              {personList.filter(p => p.name.toLowerCase().includes(searchTerm.toLowerCase())).map(person => (
                <button
                  key={person.name}
                  onClick={() => fetchGlobalLedger(person.name)}
                  className={`w-full p-3 flex items-center justify-between rounded-lg transition-colors text-left ${activePerson === person.name ? 'bg-slate-100 dark:bg-slate-800 text-slate-900' : 'text-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                >
                  <div className="flex items-center gap-3">
                    <User className="w-4 h-4" />
                    <span className="font-medium text-sm truncate">{person.name}</span>
                  </div>
                  <span className={`text-[10px] font-bold ${person.balance > 0 ? 'text-orange-600' : 'text-green-600'}`}>
                    {formatCurrency(Math.abs(person.balance))}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="md:col-span-1 space-y-4">
        <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search staff..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
            />
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden divide-y divide-gray-100 dark:divide-gray-800">
          {filteredStaff.map(staff => (
            <button
              key={staff.id}
              onClick={() => fetchLedger(staff)}
              className={`w-full p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-900/10 transition-colors text-left ${activeStaffLedger?.id === staff.id ? 'bg-slate-50 dark:bg-slate-900/20 border-l-4 border-slate-900' : ''}`}
            >
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${staff.balance > 0 ? 'bg-orange-100 dark:bg-orange-900/30' : 'bg-green-100 dark:bg-green-900/30'}`}>
                  <User className={`w-5 h-5 ${staff.balance > 0 ? 'text-orange-600' : 'text-green-600'}`} />
                </div>
                <div>
                  <p className="font-semibold text-gray-900 dark:text-white text-sm">{staff.name}</p>
                  <p className="text-[10px] text-gray-500 uppercase">{staff.staff_type}</p>
                </div>
              </div>
              <div className="text-right">
                <p className={`font-bold text-sm ${staff.balance > 0 ? 'text-orange-600' : 'text-green-600'}`}>
                  {formatCurrency(Math.abs(staff.balance))}
                </p>
                <p className="text-[10px] text-gray-400 uppercase tracking-wider">
                  {staff.balance > 0 ? "Owed to Co" : "Cr"}
                </p>
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderMainContent = () => {
    if (view === 'ledger' || view === 'global') {
      return (
        <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-6">
            <div className="flex justify-between items-center mb-6">
              <div className="text-left">
                <p className="text-xs text-gray-500 uppercase font-semibold">Remaining Balance</p>
                <p className={`text-3xl font-bold ${ledgerData.current_balance > 0 ? 'text-orange-600' : 'text-green-600'}`}>
                  {formatCurrency(Math.abs(ledgerData.current_balance))}
                </p>
                <p className="text-[10px] text-gray-500 mt-1 uppercase tracking-tighter">
                  {ledgerData.current_balance > 0 ? "Staff owes company" : "Company owes staff"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => view === 'global' ? fetchGlobalLedger(activePerson) : fetchLedger(activeStaffLedger)}
                  disabled={loading}
                  className="p-2 text-gray-500 hover:text-slate-900 dark:hover:text-slate-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors disabled:opacity-50"
                  title="Refresh Ledger"
                >
                  <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-4 mb-6 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg">
              <div className="flex items-center gap-2 text-sm text-gray-500 font-medium"><Filter className="w-4 h-4" /> Filters:</div>
              <select
                value={ledgerFilters.projectId}
                onChange={(e) => setLedgerFilters({ ...ledgerFilters, projectId: e.target.value })}
                className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
              >
                <option value="all">All Projects</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select
                value={ledgerFilters.type}
                onChange={(e) => setLedgerFilters({ ...ledgerFilters, type: e.target.value })}
                className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm outline-none"
              >
                <option value="all">All Types</option>
                <option value="ADVANCE">Advance</option>
                <option value="EXPENSE">Expense</option>
                <option value="SETTLEMENT">Settlement</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead className="bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-400 uppercase text-[10px] font-bold tracking-wider">
                  <tr>
                    <th className="px-6 py-4 w-10">
                      <input
                        type="checkbox"
                        checked={selectedRows.length > 0 && selectedRows.length === filteredLedgerTransactions.length}
                        onChange={toggleSelectAll}
                        className="rounded border-gray-300"
                      />
                    </th>
                    <th className="px-6 py-4">Date</th>
                    <th className="px-6 py-4">Person / Description</th>
                    <th className="px-6 py-4 text-right">Paid</th>
                    <th className="px-6 py-4 text-right">Spent</th>
                    <th className="px-6 py-4 text-right">Balance</th>
                    <th className="px-6 py-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {filteredLedgerTransactions.map((tx) => (
                    <tr key={tx.id} className={`hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors ${selectedRows.includes(tx.id) ? 'bg-slate-50 dark:bg-slate-900/10' : ''}`}>
                      <td className="px-6 py-4">
                        <input
                          type="checkbox"
                          checked={selectedRows.includes(tx.id)}
                          onChange={() => toggleRowSelection(tx.id)}
                          className="rounded border-gray-300"
                        />
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-gray-500 text-xs">
                        {new Date(tx.transaction_date).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                           {!tx.staff_id ? <span className="text-slate-900">[{tx.display_name || "Independent"}]</span> : tx.display_name}
                           <span className="text-[10px] bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-gray-500 font-normal">
                             {tx.transaction_type}
                           </span>
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">
                           {tx.project_id ? getProjectName(tx.project_id) : "On Account / Office"}
                        </div>
                        {tx.description && <div className="text-[11px] italic text-gray-400 mt-1">{tx.description}</div>}
                      </td>
                      <td className="px-6 py-4 text-right text-orange-600 font-medium">{tx.received > 0 ? formatCurrency(tx.received) : '-'}</td>
                      <td className="px-6 py-4 text-right text-red-600 font-medium">{tx.spent > 0 ? formatCurrency(tx.spent) : '-'}</td>
                      <td className="px-6 py-4 text-right font-bold text-slate-900 dark:text-white">{formatCurrency(tx.balance)}</td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex justify-center gap-2">
                          <button onClick={() => { setEditingTransaction(tx); setIsModalOpen(true); }} className="p-1.5 text-slate-900 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-md"><Pencil className="w-4 h-4" /></button>
                          <button onClick={() => handleDelete(tx.id)} className="p-1.5 text-red-600 hover:bg-red-50 rounded-md"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredLedgerTransactions.length === 0 && (
                    <tr><td colSpan="7" className="px-6 py-12 text-center text-gray-500 italic">No transactions found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[400px] bg-gray-50 dark:bg-gray-800/50 rounded-xl border-2 border-dashed border-gray-200 dark:border-gray-800 p-8 text-center animate-in fade-in duration-300">
        <div className="w-16 h-16 bg-slate-100 dark:bg-slate-900/30 rounded-full flex items-center justify-center mb-4">
          <BookOpen className="w-8 h-8 text-slate-900" />
        </div>
        <h3 className="text-xl font-bold text-gray-900 dark:text-white">
           {ledgerType === 'BANK' || ledgerType === 'CASH' ? 'Select a Person' : 'Staff Selection'}
        </h3>
        <p className="text-gray-600 dark:text-gray-400 mt-2 max-w-sm">
           {ledgerType === 'BANK' || ledgerType === 'CASH' 
             ? 'Choose a person from the left sidebar to view their history, or use "View Full Ledger" above.'
             : 'Choose a staff member from the left list to manage their project payments and expenses.'}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center bg-white dark:bg-gray-900 p-4 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800">
        <div className="flex items-center space-x-4">
          <button onClick={onBack} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors text-gray-600 dark:text-gray-400">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <HandCoins className="w-6 h-6 text-slate-900" />
              {staffTypeFilter === 'PARTNER' ? 'Partner Master' : (ledgerType === 'CASH' ? 'Cash Note' : 'Bank Note')}
              {(view === 'ledger' || activePerson) && (
                <span className="text-gray-400 font-normal text-lg ml-2">
                  / {activePerson || activeStaffLedger?.name}
                </span>
              )}
            </h1>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          {(view === 'ledger' || view === 'global') && (
            <>
              {selectedRows.length > 0 ? (
                <>
                  <button onClick={() => handleExportPDF(true)} className="flex items-center gap-2 bg-slate-100 text-slate-900 border border-slate-200 px-4 py-2 rounded-lg hover:bg-slate-200 text-sm font-semibold transition-all">
                    <FileText className="w-4 h-4" /> Export Selected ({selectedRows.length})
                  </button>
                  <button onClick={handleBulkDelete} className="flex items-center gap-2 bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 text-sm font-semibold transition-all shadow-lg shadow-red-700/20">
                    <Trash2 className="w-4 h-4" /> Delete Selected ({selectedRows.length})
                  </button>
                </>
              ) : (
                <>
                  <button onClick={() => handleExportPDF(false)} className="flex items-center gap-2 bg-white dark:bg-gray-900 border border-red-200 text-red-600 px-4 py-2 rounded-lg hover:bg-red-50 text-sm font-semibold transition-all">
                    <FileText className="w-4 h-4" /> Export PDF
                  </button>
                  {view === 'ledger' && (
                    <button onClick={() => setIsImportModalOpen(true)} className="flex items-center gap-2 bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 text-sm font-semibold transition-all shadow-sm">
                      <Upload className="w-4 h-4" /> Import Excel
                    </button>
                  )}
                </>
              )}
              <button
                onClick={() => { setSelectedStaffForTx(view === 'global' ? null : activeStaffLedger); setEditingTransaction(null); setIsModalOpen(true); }}
                className="flex items-center gap-2 bg-slate-900 text-white px-6 py-2 rounded-lg hover:bg-slate-950 shadow-lg transition-all font-bold"
              >
                <Plus className="w-5 h-5" /> Record Transaction
              </button>
            </>
          )}
          <button
            onClick={ledgerType === 'BANK' || ledgerType === 'CASH' ? fetchPersons : fetchStaffSummary}
            className="p-2 text-gray-500 hover:text-slate-900 rounded-lg transition-colors"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        {renderSidebar()}
        <div className="md:col-span-3">
          {renderMainContent()}
        </div>
      </div>

      {isModalOpen && (view === 'global' || selectedStaffForTx || activeStaffLedger) && (
        <StaffTransactionModal
          staff={selectedStaffForTx || activeStaffLedger}
          projects={projects}
          personList={personList}
          transaction={editingTransaction}
          excludeSalary={true}
          ledgerType={ledgerType}
          onClose={() => {
            setIsModalOpen(false);
            setEditingTransaction(null);
            if (ledgerType === 'BANK' || ledgerType === 'CASH') {
              fetchPersons();
              fetchGlobalLedger(activePerson);
            } else {
              fetchStaffSummary();
            }
            onUpdate();
          }}
        />
      )}
      {isImportModalOpen && (
        <ImportModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          entityType="partner-advance"
          staff_id={activeStaffLedger?.id}
          onImportSuccess={() => {
            fetchLedger(activeStaffLedger);
            onUpdate();
          }}
        />
      )}
    </div>
  );
};

export default StaffTransactions;
