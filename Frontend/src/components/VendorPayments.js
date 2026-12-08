import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Plus, Edit2, Trash2, FileDown, ArrowLeft, X, Calendar, Filter, RefreshCcw, Briefcase, ChevronRight, TrendingUp } from "lucide-react";
import VendorPaymentModal from "./VendorPaymentModal";
import VendorContractModal from "./VendorContractModal";
import { generateVendorVoucherPDF, generateAgencyPaymentsReportPDF, generateAgencyLedgerPDF } from "../utils/pdfGenerator";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const VendorPayments = ({ onUpdate, onBack, canGoBack, openTarget, onOpenTargetConsumed }) => {
  const [payments, setPayments] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [projects, setProjects] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isContractModalOpen, setIsContractModalOpen] = useState(false);
  const [editingPayment, setEditingPayment] = useState(null);

  // Filter States
  const [filterProject, setFilterProject] = useState("all");
  const [filterVendor, setFilterVendor] = useState("all");
  const [filterMode, setFilterMode] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    if (!openTarget || openTarget.page !== "vendor-payments" || loading) return;
    if (openTarget.modal === "vendor-payment" && openTarget.id) {
      const payment = payments.find((p) => p.id === openTarget.id);
      if (payment) {
        setEditingPayment(payment);
        setIsModalOpen(true);
      }
      onOpenTargetConsumed?.();
    }
  }, [openTarget, payments, loading]);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [paymentsRes, vendorsRes, projectsRes, contractsRes] = await Promise.all([
        axios.get(`${API}/vendor-payments`),
        axios.get(`${API}/vendors`),
        axios.get(`${API}/projects`),
        axios.get(`${API}/vendor-contracts`)
      ]);
      setPayments(paymentsRes.data);
      setVendors(vendorsRes.data);
      setProjects(projectsRes.data);
      setContracts(contractsRes.data);
    } catch (error) {
      toast.error("Failed to load data");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Delete this payment?")) return;
    try {
      await axios.delete(`${API}/vendor-payments/${id}`);
      toast.success("Payment deleted");
      fetchData();
      onUpdate();
    } catch (error) {
      toast.error("Failed to delete");
    }
  };
  const handleModalClose = () => {
    setIsModalOpen(false);
    setEditingPayment(null);
    fetchData();
    onUpdate();
  };

  const formatCurrency = (amount) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
  const formatDate = (dateStr) => {
    return new Date(dateStr).toLocaleString('en-IN', { 
      day: 'numeric', 
      month: 'short', 
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true 
    });
  };
  const getVendorName = (id) => vendors.find(v => v.id === id)?.name || 'Unknown';
  const getProjectName = (id) => projects.find(p => p.id === id)?.name || 'Unknown';

  const filteredPayments = payments.filter(p => {
    const matchesProject = filterProject === "all" || p.project_id === filterProject;
    const matchesVendor = filterVendor === "all" || p.vendor_id === filterVendor;
    const matchesMode = filterMode === "all" || p.payment_mode === filterMode;

    let matchesDate = true;
    if (startDate) {
      const sDate = new Date(startDate);
      sDate.setHours(0, 0, 0, 0);
      matchesDate = matchesDate && new Date(p.payment_date) >= sDate;
    }
    if (endDate) {
      const eDate = new Date(endDate);
      eDate.setHours(23, 59, 59, 999);
      matchesDate = matchesDate && new Date(p.payment_date) <= eDate;
    }

    return matchesProject && matchesVendor && matchesMode && matchesDate;
  });

  const clearFilters = () => {
    setFilterProject("all");
    setFilterVendor("all");
    setFilterMode("all");
    setStartDate("");
    setEndDate("");
  };

  const totalAmount = filteredPayments.reduce((sum, p) => sum + p.amount, 0);

  // Grouped Summary: Vendor + Project
  const ledgerSummary = contracts.map(contract => {
      const vendor = vendors.find(v => v.id === contract.vendor_id);
      const project = projects.find(p => p.id === contract.project_id);
      const paid = payments
          .filter(p => p.vendor_id === contract.vendor_id && p.project_id === contract.project_id)
          .reduce((sum, p) => sum + p.amount, 0);
      
      return {
          ...contract,
          vendor_name: vendor?.name || 'Unknown',
          project_name: project?.name || 'Unknown',
          total_paid: paid,
          balance: contract.contract_amount - paid
      };
  });

  const filteredLedgerSummary = ledgerSummary.filter(item => {
    const matchesProject = filterProject === "all" || item.project_id === filterProject;
    const matchesVendor = filterVendor === "all" || item.vendor_id === filterVendor;
    return matchesProject && matchesVendor;
  });

  return (
    <div className="space-y-6" data-testid="vendor-payments-page">
      <div className="flex justify-between items-center">
        <div className="flex items-center space-x-4">
          {canGoBack && (
            <button onClick={onBack} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors text-gray-600 dark:text-gray-400">
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Agency Payments & Contracts</h1>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{filteredPayments.length} payments recorded</p>
          </div>
        </div>
        <div className="flex items-center space-x-2">
          <button onClick={fetchData} className="p-2 text-gray-500 hover:text-slate-900 rounded-lg hover:bg-gray-100 transition-colors">
            <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button 
            onClick={() => setIsContractModalOpen(true)}
            className="border-2 border-slate-900 text-slate-900 px-4 py-2 rounded-lg hover:bg-slate-50 flex items-center space-x-2 font-bold text-sm"
          >
            <Briefcase className="w-4 h-4" /><span>Manage Work Contracts</span>
          </button>
          <button onClick={() => setIsModalOpen(true)} className="bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-950 flex items-center space-x-2 shadow-lg shadow-slate-900/20 font-bold text-sm">
            <Plus className="w-4 h-4" /><span>Record Payment</span>
          </button>
        </div>
      </div>

      {/* Contract Progress Summary */}
      {ledgerSummary.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center bg-slate-50/50">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
               <TrendingUp className="w-5 h-5" /> Agency Project Ledger (Contract Summary)
            </h2>
            <button 
              onClick={() => generateAgencyLedgerPDF(filteredLedgerSummary, {
                project_name: filterProject !== 'all' ? projects.find(p => p.id === filterProject)?.name : 'All Projects',
                vendor_name: filterVendor !== 'all' ? vendors.find(v => v.id === filterVendor)?.name : 'All Agencies'
              })}
              className="text-xs flex items-center gap-1 text-slate-600 hover:text-slate-900 font-bold border border-slate-200 px-2 py-1 rounded bg-white transition-colors"
            >
              <FileDown className="w-3 h-3" /> Export Summary PDF
            </button>
          </div>
          <div className="overflow-x-auto max-h-[350px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0 z-10 shadow-sm">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-bold text-gray-500 uppercase">Agency / Vendor</th>
                  <th className="px-6 py-3 text-left text-xs font-bold text-gray-500 uppercase">Project</th>
                  <th className="px-6 py-3 text-right text-xs font-bold text-gray-500 uppercase">Contract Amt</th>
                  <th className="px-6 py-3 text-right text-xs font-bold text-gray-500 uppercase">Total Paid</th>
                  <th className="px-6 py-3 text-right text-xs font-bold text-gray-500 uppercase">Remaining</th>
                  <th className="px-6 py-3 text-center text-xs font-bold text-gray-500 uppercase">Progress</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-100">
                {filteredLedgerSummary.map((item) => {
                  const progress = Math.min(100, (item.total_paid / item.contract_amount) * 100) || 0;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4 text-sm font-bold text-gray-900">{item.vendor_name}</td>
                      <td className="px-6 py-4 text-sm text-gray-600">{item.project_name}</td>
                      <td className="px-6 py-4 text-sm text-right font-semibold">{formatCurrency(item.contract_amount)}</td>
                      <td className="px-6 py-4 text-sm text-right text-blue-600 font-bold">{formatCurrency(item.total_paid)}</td>
                      <td className={`px-6 py-4 text-sm text-right font-black ${item.balance > 0 ? 'text-orange-600' : 'text-green-600'}`}>{formatCurrency(item.balance)}</td>
                      <td className="px-6 py-4">
                        <div className="w-full bg-gray-100 rounded-full h-2 min-w-[100px]">
                           <div className={`h-2 rounded-full ${progress >= 100 ? 'bg-green-500' : 'bg-blue-500'}`} style={{ width: `${progress}%` }}></div>
                        </div>
                        <p className="text-[10px] text-center mt-1 font-bold text-gray-400">{progress.toFixed(0)}% Paid</p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-gray-900 rounded-lg shadow-sm p-4 border border-gray-200 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center space-x-2 flex-1 min-w-[200px]">
            <Filter className="w-4 h-4 text-gray-400" />
            <select value={filterProject} onChange={(e) => setFilterProject(e.target.value)} className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm">
              <option value="all">All Projects</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <select value={filterVendor} onChange={(e) => setFilterVendor(e.target.value)} className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm min-w-[150px]">
            <option value="all">All Vendors</option>
            {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          {(filterProject !== "all" || filterVendor !== "all" || startDate || endDate) && (
            <button onClick={clearFilters} className="flex items-center space-x-1 text-sm text-red-600 hover:text-red-700 font-medium px-2 py-1 ml-auto">
              <X className="w-4 h-4" /><span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Payment Records Table */}
      <div className="bg-white dark:bg-gray-900 rounded-lg shadow-sm border border-gray-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center">
            <h2 className="text-lg font-bold text-gray-900">Recent Payment Records</h2>
            <div className="flex items-center gap-4">
                <span className="text-sm font-bold text-slate-500">Total Filtered: {formatCurrency(totalAmount)}</span>
                <button 
                  onClick={() => {
                    const vendor = vendors.find(v => v.id === filterVendor);
                    generateAgencyPaymentsReportPDF(
                      filteredPayments.map(p => ({
                        ...p,
                        vendor_name: vendors.find(v => v.id === p.vendor_id)?.name,
                        project_name: projects.find(proj => proj.id === p.project_id)?.name
                      })), 
                      totalAmount, 
                      { startDate, endDate },
                      vendor ? vendor.name : "All Agencies"
                    )
                  }}
                  className="text-xs flex items-center gap-1 text-slate-600 hover:text-slate-900 font-bold border border-slate-200 px-2 py-1 rounded bg-white transition-colors"
                >
                  <FileDown className="w-3 h-3" /> Export Payments PDF
                </button>
            </div>
        </div>
        <div className="overflow-x-auto max-h-[600px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50 sticky top-0 z-10 shadow-sm">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Vendor & Project</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Mode</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Invoice</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">Amount</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-100">
              {filteredPayments.map((payment) => (
                <tr key={payment.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 text-sm text-gray-500">{formatDate(payment.payment_date)}</td>
                  <td className="px-6 py-4">
                    <p className="text-sm font-bold text-gray-900">{getVendorName(payment.vendor_id)}</p>
                    <p className="text-xs text-gray-500 flex items-center gap-1"><Briefcase className="w-3 h-3" /> {getProjectName(payment.project_id)}</p>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-500">{payment.payment_mode}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{payment.invoice_number || '-'}</td>
                  <td className="px-6 py-4 text-sm text-right font-black text-slate-900">{formatCurrency(payment.amount)}</td>
                  <td className="px-6 py-4 text-right text-sm">
                    <div className="flex justify-end gap-2">
                       <button onClick={() => { const v = vendors.find(v => v.id === payment.vendor_id); const p = projects.find(p => p.id === payment.project_id); if (v && p) generateVendorVoucherPDF(payment, v, p); }} className="p-1.5 text-green-600 hover:bg-green-50 rounded" title="Download Voucher"><FileDown className="w-4 h-4" /></button>
                       <button onClick={() => { setEditingPayment(payment); setIsModalOpen(true); }} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded"><Edit2 className="w-4 h-4" /></button>
                       <button onClick={() => handleDelete(payment.id)} className="p-1.5 text-red-600 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && <VendorPaymentModal payment={editingPayment} vendors={vendors} projects={projects} onClose={handleModalClose} />}
      {isContractModalOpen && <VendorContractModal vendors={vendors} projects={projects} onClose={() => { setIsContractModalOpen(false); fetchData(); }} />}
    </div>
  );
};

export default VendorPayments;
