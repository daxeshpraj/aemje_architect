import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { 
  Briefcase, 
  Plus, 
  Trash2, 
  Edit, 
  X, 
  Download, 
  Calendar, 
  Search, 
  RefreshCcw, 
  FileText, 
  FileSpreadsheet
} from "lucide-react";
import { 
  generateBillingInvoicePDF, 
  generateProjectLedgerPDF,
  generateScopeAndPaymentDetailsPDF
} from "@/utils/pdfGenerator";

const API = process.env.REACT_APP_API_URL || "/api";

const formatCurrency = (amount) => {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount || 0);
};

const formatDate = (dateStr) => {
  if (!dateStr) return "-";
  const date = new Date(dateStr);
  if (isNaN(date)) return "-";
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
};

const toLocalDateString = (dateObj) => {
  if (!dateObj) return "";
  const d = new Date(dateObj);
  if (isNaN(d.getTime())) return "";
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export default function Billing() {
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedProject, setSelectedProject] = useState(null);

  // Ledger & Financial Data State
  const [ledgerData, setLedgerData] = useState({ ledger: [], summary: {}, project: {} });
  const [additionalWorks, setAdditionalWorks] = useState([]);
  const [customerPayments, setCustomerPayments] = useState([]);
  const [discounts, setDiscounts] = useState([]);
  
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Filters for Ledger
  const [searchTerm, setSearchTerm] = useState("");
  const [ledgerFilters, setLedgerFilters] = useState({
    startDate: "",
    endDate: "",
    type: "all" // "all" | "Inflow" | "Outflow"
  });

  // Modal States
  const [isWorkModalOpen, setIsWorkModalOpen] = useState(false);
  const [editingWork, setEditingWork] = useState(null);
  
  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState(null);
  
  // Modal Form States
  const [workFormData, setWorkFormData] = useState({
    title: "",
    amount: "",
    date: toLocalDateString(new Date()),
    description: "",
    variationType: "ADDITION" // "ADDITION" | "DEDUCTION"
  });

  const [discountFormData, setDiscountFormData] = useState({
    title: "",
    amount: "",
    date: toLocalDateString(new Date()),
    description: ""
  });

  // Fetch all projects on mount
  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const res = await axios.get(`${API}/projects`);
        setProjects(res.data);
      } catch (err) {
        toast.error("Failed to load projects");
      }
    };
    fetchProjects();
  }, []);

  // Fetch all related project data when selectedProjectId changes
  useEffect(() => {
    if (!selectedProjectId) {
      setSelectedProject(null);
      setLedgerData({ ledger: [], summary: {}, project: {} });
      setAdditionalWorks([]);
      setCustomerPayments([]);
      setDiscounts([]);
      return;
    }
    fetchAllProjectData(selectedProjectId);
  }, [selectedProjectId]);

  const fetchAllProjectData = async (projId) => {
    setLoading(true);
    try {
      // 1. Fetch project details
      const projRes = await axios.get(`${API}/projects/${projId}`);
      setSelectedProject(projRes.data);

      // 2. Fetch project ledger
      const ledgerRes = await axios.get(`${API}/projects/${projId}/ledger`);
      setLedgerData(ledgerRes.data);

      // 3. Fetch scope variations
      const worksRes = await axios.get(`${API}/additional-work?project_id=${projId}`);
      setAdditionalWorks(worksRes.data);

      // 4. Fetch client payments
      const paymentsRes = await axios.get(`${API}/customer-payments`);
      const filteredPayments = paymentsRes.data.filter((p) => p.project_id === projId);
      setCustomerPayments(filteredPayments);

      // 5. Fetch discounts
      const discountsRes = await axios.get(`${API}/discounts?project_id=${projId}`);
      setDiscounts(discountsRes.data);
    } catch (err) {
      toast.error("Failed to load project financials");
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!selectedProjectId) return;
    setRefreshing(true);
    try {
      const ledgerRes = await axios.get(`${API}/projects/${selectedProjectId}/ledger`);
      setLedgerData(ledgerRes.data);

      const worksRes = await axios.get(`${API}/additional-work?project_id=${selectedProjectId}`);
      setAdditionalWorks(worksRes.data);

      const discountsRes = await axios.get(`${API}/discounts?project_id=${selectedProjectId}`);
      setDiscounts(discountsRes.data);

      const projRes = await axios.get(`${API}/projects/${selectedProjectId}`);
      setSelectedProject(projRes.data);
      toast.success("Financial records updated");
    } catch (err) {
      toast.error("Failed to refresh data");
    } finally {
      setRefreshing(false);
    }
  };

  // --- Scope Variation Handlers ---
  const handleOpenAddWork = () => {
    setEditingWork(null);
    setWorkFormData({
      title: "",
      amount: "",
      date: toLocalDateString(new Date()),
      description: "",
      variationType: "ADDITION"
    });
    setIsWorkModalOpen(true);
  };

  const handleOpenEditWork = (work) => {
    setEditingWork(work);
    setWorkFormData({
      title: work.title,
      amount: Math.abs(work.amount).toString(),
      date: toLocalDateString(work.date),
      description: work.description || "",
      variationType: work.amount < 0 ? "DEDUCTION" : "ADDITION"
    });
    setIsWorkModalOpen(true);
  };

  const handleDeleteWork = async (id) => {
    if (!window.confirm("Are you sure you want to delete this variation?")) return;
    try {
      await axios.delete(`${API}/additional-work/${id}`);
      toast.success("Scope variation deleted");
      handleRefresh();
    } catch (err) {
      toast.error("Failed to delete scope variation");
    }
  };

  const handleSubmitWork = async (e) => {
    e.preventDefault();
    if (!workFormData.title || !workFormData.amount || !workFormData.date) {
      toast.error("Please fill all required fields");
      return;
    }
    try {
      const amountVal = parseFloat(workFormData.amount);
      const finalAmount = workFormData.variationType === "DEDUCTION" ? -amountVal : amountVal;
      const payload = {
        title: workFormData.title,
        amount: finalAmount,
        date: new Date(workFormData.date).toISOString(),
        description: workFormData.description,
        project_id: selectedProjectId
      };

      if (editingWork) {
        await axios.put(`${API}/additional-work/${editingWork.id}`, payload);
        toast.success("Variation updated successfully");
      } else {
        await axios.post(`${API}/additional-work`, payload);
        toast.success("Variation added successfully");
      }
      setIsWorkModalOpen(false);
      handleRefresh();
    } catch (err) {
      toast.error("Failed to save variation");
    }
  };

  // --- Discount Handlers ---
  const handleOpenAddDiscount = () => {
    setEditingDiscount(null);
    setDiscountFormData({
      title: "",
      amount: "",
      date: toLocalDateString(new Date()),
      description: ""
    });
    setIsDiscountModalOpen(true);
  };

  const handleOpenEditDiscount = (discount) => {
    setEditingDiscount(discount);
    setDiscountFormData({
      title: discount.title,
      amount: discount.amount.toString(),
      date: toLocalDateString(discount.date),
      description: discount.description || ""
    });
    setIsDiscountModalOpen(true);
  };

  const handleDeleteDiscount = async (id) => {
    if (!window.confirm("Are you sure you want to delete this discount log?")) return;
    try {
      await axios.delete(`${API}/discounts/${id}`);
      toast.success("Discount deleted");
      handleRefresh();
    } catch (err) {
      toast.error("Failed to delete discount");
    }
  };

  const handleSubmitDiscount = async (e) => {
    e.preventDefault();
    if (!discountFormData.title || !discountFormData.amount || !discountFormData.date) {
      toast.error("Please fill all required fields");
      return;
    }
    try {
      const payload = {
        title: discountFormData.title,
        amount: parseFloat(discountFormData.amount),
        date: new Date(discountFormData.date).toISOString(),
        description: discountFormData.description,
        project_id: selectedProjectId
      };

      if (editingDiscount) {
        await axios.put(`${API}/discounts/${editingDiscount.id}`, payload);
        toast.success("Discount updated successfully");
      } else {
        await axios.post(`${API}/discounts`, payload);
        toast.success("Discount logged successfully");
      }
      setIsDiscountModalOpen(false);
      handleRefresh();
    } catch (err) {
      toast.error("Failed to save discount");
    }
  };

  // --- Ledger Excel/CSV Export ---
  const exportLedgerExcel = () => {
    if (!ledgerData.ledger || ledgerData.ledger.length === 0) {
      toast.info("No ledger entries to export");
      return;
    }
    const metadata = [
      `"Project Name:", "${(selectedProject?.name || "").replace(/"/g, '""')}"`,
      `"Client Name:", "${(selectedProject?.client_name || "").replace(/"/g, '""')}"`,
      `"Total Contract Value (Revised):", "${ledgerData.summary?.contract_value || 0}"`,
      `"Total Received:", "${ledgerData.summary?.total_received || 0}"`,
      `"Total Spent:", "${ledgerData.summary?.total_spent || 0}"`,
      `"Outstanding Balance:", "${(ledgerData.summary?.contract_value || 0) - (ledgerData.summary?.total_received || 0)}"`,
      ""
    ];

    const headers = ["Date", "Particulars", "Category", "Type", "Amount", "Reference", "Running Balance"];
    const rows = filteredLedger.map(item => [
      `"${formatDate(item.date)}"`,
      `"${(item.particulars || '').replace(/"/g, '""')}"`,
      `"${(item.category || '').replace(/"/g, '""')}"`,
      `"${(item.type || '').replace(/"/g, '""')}"`,
      item.amount,
      `"${(item.reference || '').replace(/"/g, '""')}"`,
      item.balance
    ]);

    const csvContent = [
      ...metadata,
      headers.join(","),
      ...rows.map(e => e.join(","))
    ].join("\n");

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `Ledger_${selectedProject?.name.replace(/\s+/g, '_')}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Excel/CSV exported");
  };

  // Filtering Logic for Ledger list
  const filteredLedger = (ledgerData.ledger || []).filter((item) => {
    const matchesSearch = 
      (item.particulars || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.category || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.reference || "").toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesType = ledgerFilters.type === "all" || item.type === ledgerFilters.type;
    
    let matchesDate = true;
    if (ledgerFilters.startDate) {
      matchesDate = matchesDate && new Date(item.date) >= new Date(ledgerFilters.startDate);
    }
    if (ledgerFilters.endDate) {
      matchesDate = matchesDate && new Date(item.date) <= new Date(ledgerFilters.endDate);
    }
    
    return matchesSearch && matchesType && matchesDate;
  });

  // Calculate variations & summary cards values directly
  const originalContract = selectedProject ? (selectedProject.original_contract_amount ?? selectedProject.contract_amount ?? 0) : 0;
  const totalScopeAmount = selectedProject
    ? (selectedProject.total_scope_amount ?? (selectedProject.scopes || []).reduce((sum, s) => sum + Math.abs(s.contract_amount || 0), 0))
    : 0;
  
  const additionsVal = additionalWorks
    .filter((w) => (w.amount || 0) >= 0)
    .reduce((sum, w) => sum + w.amount, 0);

  const deductionsVal = additionalWorks
    .filter((w) => (w.amount || 0) < 0)
    .reduce((sum, w) => sum + Math.abs(w.amount), 0);

  const discountsVal = discounts.reduce((sum, d) => sum + d.amount, 0);
  const revisedProjectValue = originalContract + additionsVal - deductionsVal - discountsVal - totalScopeAmount;
  const totalReceived = customerPayments.reduce((sum, p) => sum + p.amount, 0);
  const outstandingBalance = revisedProjectValue - totalReceived;

  return (
    <div className="space-y-6">
      {/* Top Header Selector */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between border-b pb-4 gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white tracking-tight">
            Billing & Invoicing
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Manage contract values, extra/reduced work variations, client discounts, and track the project ledger.
          </p>
        </div>
        
        {/* Project Dropdown */}
        <div className="flex items-center space-x-3">
          <Briefcase className="w-5 h-5 text-slate-500" />
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="block w-64 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-sm focus:border-indigo-500 focus:ring-indigo-500 sm:text-sm"
          >
            <option value="">Select a Project...</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {selectedProjectId && selectedProject ? (
        <div className="space-y-6 animate-in fade-in duration-300">
          
          {/* Summary Dashboard Cards */}
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${discountsVal > 0 ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-6`}>
            <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Given Estimate Amount</p>
              <p className="text-2xl font-bold text-slate-800 dark:text-slate-100 mt-1">
                {formatCurrency(originalContract)}
              </p>
            </div>
            
            <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Variations (Net)</p>
              <p className={`text-2xl font-bold mt-1 ${additionsVal - deductionsVal >= 0 ? "text-green-600" : "text-red-600"}`}>
                {formatCurrency(additionsVal - deductionsVal)}
              </p>
              <div className="flex justify-between text-xs text-gray-400 mt-1">
                <span>Extra Work: +{formatCurrency(additionsVal)}</span>
                <span>Reduced Work: -{formatCurrency(deductionsVal)}</span>
              </div>
            </div>

            {discountsVal > 0 && (
              <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Discounts Given</p>
                <p className="text-2xl font-bold text-amber-600 mt-1">
                  {formatCurrency(discountsVal)}
                </p>
              </div>
            )}

            <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-blue-250 dark:border-blue-900 shadow-sm bg-blue-50/20 dark:bg-blue-950/10">
              <p className="text-xs font-semibold text-blue-900 dark:text-blue-400 uppercase tracking-wider">Outstanding Balance</p>
              <p className="text-2xl font-bold text-blue-700 dark:text-blue-300 mt-1">
                {formatCurrency(outstandingBalance)}
              </p>
              <div className="flex justify-between text-xs text-gray-400 mt-1">
                <span>Revised Value: {formatCurrency(revisedProjectValue)}</span>
                <span>Received: {formatCurrency(totalReceived)}</span>
              </div>
            </div>
          </div>

          {/* Unified Action Grid Section */}
          <div className="bg-white dark:bg-gray-900 rounded-xl p-6 border border-gray-200 dark:border-gray-800 shadow-sm">
            <h3 className="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-wider mb-4">Billing Operations</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <button
                onClick={() => generateBillingInvoicePDF(selectedProject, additionalWorks, customerPayments, discounts)}
                className="flex items-center justify-center gap-2 px-6 py-4 bg-slate-900 dark:bg-slate-800 hover:bg-slate-950 text-white font-semibold rounded-xl transition shadow shadow-slate-900/10"
              >
                <FileText className="w-5 h-5" />
                <span>Download Bill</span>
              </button>
              
              <button
                onClick={handleOpenAddWork}
                className="flex items-center justify-center gap-2 px-6 py-4 border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-slate-400 text-gray-700 dark:text-gray-300 hover:text-slate-900 dark:hover:text-white font-semibold rounded-xl transition"
              >
                <Plus className="w-5 h-5 text-gray-400" />
                <span>Create Bill</span>
              </button>
              
              <button
                onClick={handleOpenAddDiscount}
                className="flex items-center justify-center gap-2 px-6 py-4 border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-slate-400 text-gray-700 dark:text-gray-300 hover:text-slate-900 dark:hover:text-white font-semibold rounded-xl transition"
              >
                <Plus className="w-5 h-5 text-gray-400" />
                <span>Add Discount</span>
              </button>
            </div>
          </div>

          {/* Ledger Statement Section */}
          <div className="space-y-4">
            {/* Ledger Filters */}
            <div className="bg-white dark:bg-gray-900 rounded-xl p-4 border border-gray-200 dark:border-gray-800 shadow-sm">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex-1 min-w-[250px] relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Search ledger entries..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white outline-none"
                  />
                </div>
                
                <select
                  value={ledgerFilters.type}
                  onChange={(e) => setLedgerFilters({ ...ledgerFilters, type: e.target.value })}
                  className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white outline-none"
                >
                  <option value="all">All Types</option>
                  <option value="Inflow">Inflow (+)</option>
                  <option value="Outflow">Outflow (-)</option>
                </select>

                <div className="flex items-center space-x-2">
                  <Calendar className="w-4 h-4 text-gray-400" />
                  <input
                    type="date"
                    value={ledgerFilters.startDate}
                    onChange={(e) => setLedgerFilters({ ...ledgerFilters, startDate: e.target.value })}
                    className="px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white outline-none"
                  />
                  <span className="text-gray-400 text-sm">to</span>
                  <input
                    type="date"
                    value={ledgerFilters.endDate}
                    onChange={(e) => setLedgerFilters({ ...ledgerFilters, endDate: e.target.value })}
                    className="px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white outline-none"
                  />
                </div>

                <button
                  onClick={exportLedgerExcel}
                  className="inline-flex items-center px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg text-slate-700 dark:text-slate-200 bg-white dark:bg-gray-900 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-sm"
                  title="Export Excel"
                >
                  <FileSpreadsheet className="w-4 h-4 mr-1 text-emerald-600" />
                  Excel
                </button>

                {(searchTerm || ledgerFilters.startDate || ledgerFilters.endDate || ledgerFilters.type !== "all") && (
                  <button
                    onClick={() => {
                      setSearchTerm("");
                      setLedgerFilters({ startDate: "", endDate: "", type: "all" });
                    }}
                    className="flex items-center space-x-1 text-sm text-red-650 font-medium px-2 py-1 ml-auto"
                  >
                    <X className="w-4 h-4" />
                    <span>Clear Filters</span>
                  </button>
                )}
              </div>
            </div>

            {/* Ledger Table */}
            <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
              <div className="p-4 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-900/50">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">Project Financial Ledger</h3>
                <button onClick={handleRefresh} disabled={refreshing} className="p-1 hover:bg-gray-200 rounded text-slate-500">
                  <RefreshCcw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                  <thead className="bg-slate-50 dark:bg-gray-900/30">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Date</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Particulars</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Category</th>
                      <th className="px-6 py-3 text-right text-xs font-semibold text-green-600 uppercase">Inflow (+)</th>
                      <th className="px-6 py-3 text-right text-xs font-semibold text-red-600 uppercase">Outflow (-)</th>
                      <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 uppercase">Running Balance</th>
                      <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 uppercase">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-800">
                    {filteredLedger.length > 0 ? (
                      filteredLedger.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/20 group">
                          <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100">
                            {formatDate(item.date)}
                          </td>
                          <td className="px-6 py-4 text-sm">
                            <div className="font-semibold text-gray-900 dark:text-white">{item.particulars}</div>
                            {item.reference && <div className="text-xs text-gray-500 mt-1">Ref: {item.reference}</div>}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full uppercase tracking-wider ${
                              item.type === "Inflow" 
                                ? "bg-green-50 text-green-700 border border-green-200" 
                                : "bg-red-50 text-red-700 border border-red-200"
                            }`}>
                              {item.category}
                            </span>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-semibold text-green-600">
                            {item.type === "Inflow" ? formatCurrency(item.amount) : "-"}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-semibold text-red-600">
                            {item.type === "Outflow" ? formatCurrency(item.amount) : "-"}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-gray-900 dark:text-white bg-slate-50/30">
                            {formatCurrency(item.balance)}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-medium">
                            {item.is_additional_work ? (
                              <div className="flex justify-center space-x-2">
                                  <button
                                    onClick={() => {
                                      const w = additionalWorks.find((x) => x.id === item.id);
                                      if (w) handleOpenEditWork(w);
                                    }}
                                    className="text-slate-600 hover:text-slate-900 p-1"
                                    title="Edit"
                                  >
                                    <Edit className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteWork(item.id)}
                                    className="text-red-600 hover:text-red-900 p-1"
                                    title="Delete"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                            ) : item.is_discount ? (
                              <div className="flex justify-center space-x-2">
                                  <button
                                    onClick={() => {
                                      const d = discounts.find((x) => x.id === item.id);
                                      if (d) handleOpenEditDiscount(d);
                                    }}
                                    className="text-slate-600 hover:text-slate-900 p-1"
                                    title="Edit"
                                  >
                                    <Edit className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteDiscount(item.id)}
                                    className="text-red-600 hover:text-red-900 p-1"
                                    title="Delete"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                            ) : (
                              <span className="text-[10px] text-gray-400 italic">Central Transaction</span>
                            )}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="7" className="px-6 py-12 text-center text-sm text-gray-500">
                          No ledger entries found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 p-12 text-center">
          <Briefcase className="w-12 h-12 text-gray-400 mx-auto mb-4" />
          <h3 className="text-lg font-bold text-gray-900 dark:text-white">No Project Selected</h3>
          <p className="text-sm text-gray-500 mt-1">Please select a project from the dropdown in the header to manage discounts, variations, and view statements.</p>
        </div>
      )}

      {/* MODAL 1: Add/Edit Extra/Reduce Work */}
      {isWorkModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-gray-900 rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto border border-gray-250 dark:border-gray-800">
            <div className="flex justify-between items-center p-6 border-b border-gray-200 dark:border-gray-800">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                {editingWork ? "Edit Extra/Reduce Work" : "Create Bill"}
              </h2>
              <button onClick={() => setIsWorkModalOpen(false)} className="text-gray-400 hover:text-gray-650">
                <X className="w-6 h-6" />
              </button>
            </div>
            
            <form onSubmit={handleSubmitWork} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                  Title / Particulars *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Balcony Grill Addition"
                  value={workFormData.title}
                  onChange={(e) => setWorkFormData({ ...workFormData, title: e.target.value })}
                  className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                  Variation Type *
                </label>
                <div className="flex gap-4">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input 
                      type="radio" 
                      name="variationType" 
                      value="ADDITION" 
                      checked={workFormData.variationType === "ADDITION"}
                      onChange={() => setWorkFormData({ ...workFormData, variationType: "ADDITION" })}
                      className="text-slate-900 focus:ring-slate-700" 
                    />
                    <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Extra Work (+)</span>
                  </label>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input 
                      type="radio" 
                      name="variationType" 
                      value="DEDUCTION" 
                      checked={workFormData.variationType === "DEDUCTION"}
                      onChange={() => setWorkFormData({ ...workFormData, variationType: "DEDUCTION" })}
                      className="text-slate-900 focus:ring-slate-700" 
                    />
                    <span className="text-sm font-medium text-red-650">Reduced Work (-)</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                    Amount (Rs.) *
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    placeholder="e.g. 15000"
                    value={workFormData.amount}
                    onChange={(e) => setWorkFormData({ ...workFormData, amount: e.target.value })}
                    className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={workFormData.date}
                    onChange={(e) => setWorkFormData({ ...workFormData, date: e.target.value })}
                    className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                  Description / Remarks
                </label>
                <textarea
                  rows="3"
                  placeholder="Details about this extra/reduced work..."
                  value={workFormData.description}
                  onChange={(e) => setWorkFormData({ ...workFormData, description: e.target.value })}
                  className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                />
              </div>

              <div className="flex justify-end space-x-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsWorkModalOpen(false)}
                  className="px-4 py-2 border rounded-lg text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-950 text-white rounded-lg"
                >
                  {editingWork ? "Update" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Add/Edit Discount */}
      {isDiscountModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-gray-900 rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto border border-gray-250 dark:border-gray-800">
            <div className="flex justify-between items-center p-6 border-b border-gray-200 dark:border-gray-800">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                {editingDiscount ? "Edit Discount Log" : "Log New Discount"}
              </h2>
              <button onClick={() => setIsDiscountModalOpen(false)} className="text-gray-400 hover:text-gray-650">
                <X className="w-6 h-6" />
              </button>
            </div>
            
            <form onSubmit={handleSubmitDiscount} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                  Discount Title / Label *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Final Settlement Discount"
                  value={discountFormData.title}
                  onChange={(e) => setDiscountFormData({ ...discountFormData, title: e.target.value })}
                  className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                    Amount (Rs.) *
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    placeholder="e.g. 5000"
                    value={discountFormData.amount}
                    onChange={(e) => setDiscountFormData({ ...discountFormData, amount: e.target.value })}
                    className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={discountFormData.date}
                    onChange={(e) => setDiscountFormData({ ...discountFormData, date: e.target.value })}
                    className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                  Description / Remarks
                </label>
                <textarea
                  rows="3"
                  placeholder="Details about this discount..."
                  value={discountFormData.description}
                  onChange={(e) => setDiscountFormData({ ...discountFormData, description: e.target.value })}
                  className="w-full px-4 py-2 border rounded-lg dark:bg-gray-900 dark:border-gray-700 dark:text-white"
                />
              </div>

              <div className="flex justify-end space-x-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsDiscountModalOpen(false)}
                  className="px-4 py-2 border rounded-lg text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-950 text-white rounded-lg"
                >
                  {editingDiscount ? "Update" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
