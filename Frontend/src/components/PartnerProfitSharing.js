import React, { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { 
  ArrowLeft, 
  Search, 
  X, 
  TrendingUp, 
  Users, 
  Plus, 
  Trash2, 
  Pencil,
  Percent,
  CheckCircle,
  UserCheck,
  FileText
} from "lucide-react";
import { generatePartnerProfitSharingPDF } from "../utils/pdfGenerator";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL || "";
const API = `${BACKEND_URL}/api`;

const PartnerProfitSharing = ({ onBack, canGoBack }) => {
  const [data, setData] = useState({ projects: [], partners: [] });
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  
  // Modal states
  const [selectedProject, setSelectedProject] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formPartnerId, setFormPartnerId] = useState("");
  const [formPercentage, setFormPercentage] = useState("");

  // Settlement modal states
  const [selectedPartner, setSelectedPartner] = useState(null);
  const [isSettlementModalOpen, setIsSettlementModalOpen] = useState(false);
  const [settlementAmount, setSettlementAmount] = useState("");
  const [settlementDate, setSettlementDate] = useState(new Date().toISOString().split("T")[0]);
  const [settlementLedgerType, setSettlementLedgerType] = useState("BANK");
  const [settlementReferenceNumber, setSettlementReferenceNumber] = useState("");
  const [settlementDescription, setSettlementDescription] = useState("");

  // Project Type filter
  const [typeFilter, setTypeFilter] = useState("all");

  // History modal states
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [historyPartner, setHistoryPartner] = useState(null);
  const [settlementList, setSettlementList] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Edit Settlement states
  const [editingSettlement, setEditingSettlement] = useState(null);
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editLedgerType, setEditLedgerType] = useState("BANK");
  const [editReferenceNumber, setEditReferenceNumber] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const fetchData = async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API}/partner-shares/completed-projects`);
      setData(response.data);
    } catch (error) {
      console.error(error);
      toast.error("Failed to load completed projects and partner shares");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const formatCurrency = (amount) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount || 0);

  const formatPercent = (pct) => `${Number(pct).toFixed(1)}%`;

  // Filter projects by search term and project type
  const filteredProjects = data.projects.filter(p => {
    const matchesSearch = !searchTerm ||
      p.project_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.client_name?.toLowerCase().includes(searchTerm.toLowerCase());
      
    const matchesType = typeFilter === "all" ||
      (p.project_type && (
        p.project_type.toUpperCase() === typeFilter.toUpperCase() ||
        p.project_type.toUpperCase().includes(typeFilter.toUpperCase()) ||
        typeFilter.toUpperCase().includes(p.project_type.toUpperCase())
      ));
      
    return matchesSearch && matchesType;
  });

  // Calculate summary metrics
  const totalCompletedProjects = filteredProjects.length;
  const totalNetProfit = filteredProjects.reduce((sum, p) => sum + (p.net_profit || 0), 0);
  const totalPartnerPayouts = filteredProjects.reduce((sum, p) => 
    sum + p.partner_shares.reduce((subSum, s) => subSum + (s.calculated_payout || 0), 0)
  , 0);

  // Group total earnings by partner
  const partnerSummaries = {};
  data.partners.forEach(partner => {
    partnerSummaries[partner.id] = {
      id: partner.id,
      name: partner.name,
      totalEarned: 0,
      totalSettled: partner.total_settled || 0,
      projectsCount: 0
    };
  });

  data.projects.forEach(p => {
    p.partner_shares.forEach(s => {
      if (partnerSummaries[s.partner_id]) {
        partnerSummaries[s.partner_id].totalEarned += s.calculated_payout || 0;
        partnerSummaries[s.partner_id].projectsCount += 1;
      }
    });
  });

  // Open Mapping modal
  const handleOpenModal = (project) => {
    setSelectedProject(project);
    setFormPartnerId("");
    setFormPercentage("");
    setIsModalOpen(true);
  };

  // Close modal
  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedProject(null);
  };

  // Open Settlement modal
  const handleOpenSettlementModal = (partnerSummaryObj) => {
    const outstanding = partnerSummaryObj.totalEarned - partnerSummaryObj.totalSettled;
    setSelectedPartner(partnerSummaryObj);
    setSettlementAmount(outstanding > 0 ? String(outstanding) : "");
    setSettlementDate(new Date().toISOString().split("T")[0]);
    setSettlementLedgerType("BANK");
    setSettlementReferenceNumber("");
    setSettlementDescription(`Settlement of partner earnings for ${partnerSummaryObj.name}`);
    setIsSettlementModalOpen(true);
  };

  const handleCloseSettlementModal = () => {
    setIsSettlementModalOpen(false);
    setSelectedPartner(null);
  };

  // Record Settlement Transaction
  const handleSaveSettlement = async (e) => {
    e.preventDefault();
    if (!settlementAmount) {
      toast.error("Please enter a settlement amount");
      return;
    }
    const amt = parseFloat(settlementAmount);
    if (isNaN(amt) || amt <= 0) {
      toast.error("Amount must be greater than 0");
      return;
    }

    try {
      await axios.post(`${API}/staff-transactions`, {
        staff_id: selectedPartner.id,
        transaction_type: "SETTLEMENT",
        amount: amt,
        transaction_date: new Date(settlementDate).toISOString(),
        description: settlementDescription || `Settlement of partner earnings for ${selectedPartner.name}`,
        reference_number: settlementReferenceNumber || null,
        ledger_type: settlementLedgerType,
        is_advance: false
      });
      
      toast.success("Settlement recorded successfully");
      setIsSettlementModalOpen(false);
      setSelectedPartner(null);
      
      // Refresh completed projects & partner summaries
      fetchData();
    } catch (error) {
      console.error(error);
      toast.error("Failed to record settlement");
    }
  };

  // Open History modal
  const handleOpenHistoryModal = async (partner) => {
    setHistoryPartner(partner);
    setIsHistoryModalOpen(true);
    fetchSettlements(partner.id);
  };

  const handleCloseHistoryModal = () => {
    setIsHistoryModalOpen(false);
    setHistoryPartner(null);
    setSettlementList([]);
    setEditingSettlement(null);
  };

  const fetchSettlements = async (partnerId) => {
    try {
      setHistoryLoading(true);
      const response = await axios.get(`${API}/staff-transactions?staff_id=${partnerId}`);
      const filtered = response.data.filter(tx => tx.transaction_type === "SETTLEMENT");
      setSettlementList(filtered);
    } catch (error) {
      console.error(error);
      toast.error("Failed to load settlements");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleDeleteSettlement = async (txId) => {
    if (!window.confirm("Are you sure you want to delete this settlement transaction?")) return;
    try {
      await axios.delete(`${API}/staff-transactions/${txId}`);
      toast.success("Settlement deleted successfully");
      fetchSettlements(historyPartner.id);
      fetchData();
    } catch (error) {
      console.error(error);
      toast.error("Failed to delete settlement");
    }
  };

  const handleStartEdit = (settlement) => {
    setEditingSettlement(settlement);
    setEditAmount(String(settlement.amount));
    setEditDate(new Date(settlement.transaction_date).toISOString().split("T")[0]);
    setEditLedgerType(settlement.ledger_type || "BANK");
    setEditReferenceNumber(settlement.reference_number || "");
    setEditDescription(settlement.description || "");
  };

  const handleCancelEdit = () => {
    setEditingSettlement(null);
  };

  const handleSaveEditSettlement = async (e) => {
    e.preventDefault();
    if (!editAmount) {
      toast.error("Please enter a settlement amount");
      return;
    }
    const amt = parseFloat(editAmount);
    if (isNaN(amt) || amt <= 0) {
      toast.error("Amount must be greater than 0");
      return;
    }

    try {
      await axios.put(`${API}/staff-transactions/${editingSettlement.id}`, {
        staff_id: historyPartner.id,
        transaction_type: "SETTLEMENT",
        amount: amt,
        transaction_date: new Date(editDate).toISOString(),
        description: editDescription || `Settlement of partner earnings for ${historyPartner.name}`,
        reference_number: editReferenceNumber || null,
        ledger_type: editLedgerType,
        is_advance: false
      });
      toast.success("Settlement updated successfully");
      setEditingSettlement(null);
      fetchSettlements(historyPartner.id);
      fetchData();
    } catch (error) {
      console.error(error);
      toast.error("Failed to update settlement");
    }
  };

  // Add/Edit Mapping
  const handleSaveMapping = async (e) => {
    e.preventDefault();
    if (!formPartnerId || !formPercentage) {
      toast.error("Please fill in all fields");
      return;
    }
    const pct = parseFloat(formPercentage);
    if (isNaN(pct) || pct < 0 || pct > 100) {
      toast.error("Percentage must be between 0 and 100");
      return;
    }

    // Check if total percentage for project exceeds 100%
    const currentTotal = selectedProject.partner_shares
      .filter(s => s.partner_id !== formPartnerId)
      .reduce((sum, s) => sum + s.share_percentage, 0);
    
    if (currentTotal + pct > 100) {
      toast.error(`Total partner share cannot exceed 100%. Currently allocated: ${currentTotal}%`);
      return;
    }

    try {
      await axios.post(`${API}/partner-shares`, {
        project_id: selectedProject.project_id,
        partner_id: formPartnerId,
        profit_percentage: pct
      });
      toast.success("Profit share updated successfully");
      
      // Update local state to show change in modal immediately before refetching
      const updatedSharesRes = await axios.get(`${API}/partner-shares/completed-projects`);
      setData(updatedSharesRes.data);
      
      // Find the updated project and update selectedProject
      const updatedProj = updatedSharesRes.data.projects.find(p => p.project_id === selectedProject.project_id);
      setSelectedProject(updatedProj);

      setFormPartnerId("");
      setFormPercentage("");
    } catch (error) {
      toast.error("Failed to save profit share mapping");
    }
  };

  // Delete Mapping
  const handleDeleteMapping = async (shareId) => {
    try {
      await axios.delete(`${API}/partner-shares/${shareId}`);
      toast.success("Profit share mapping removed");
      
      const updatedSharesRes = await axios.get(`${API}/partner-shares/completed-projects`);
      setData(updatedSharesRes.data);
      
      const updatedProj = updatedSharesRes.data.projects.find(p => p.project_id === selectedProject.project_id);
      setSelectedProject(updatedProj);
    } catch (error) {
      toast.error("Failed to delete mapping");
    }
  };

  return (
    <div className="space-y-6" data-testid="partner-profit-sharing-page">
      {/* Header section */}
      <div className="flex items-center justify-between">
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
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Partner Profit Sharing</h1>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
              Map partner profit percentages and monitor returns across completed projects
            </p>
          </div>
        </div>
        <button
          onClick={() => generatePartnerProfitSharingPDF(filteredProjects, data.partners, partnerSummaries)}
          className="flex items-center space-x-2 bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-950 transition-all font-semibold text-sm shadow-sm"
        >
          <FileText className="w-4.5 h-4.5" />
          <span>Export PDF Report</span>
        </button>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Completed Projects</p>
            <p className="text-3xl font-bold text-gray-900 dark:text-white mt-2">{totalCompletedProjects}</p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center text-blue-600">
            <CheckCircle className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Total Project Profit</p>
            <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 mt-2">
              {formatCurrency(totalNetProfit)}
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 flex items-center justify-center text-emerald-600">
            <TrendingUp className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Distributed Share</p>
            <p className="text-3xl font-bold text-indigo-600 dark:text-indigo-400 mt-2">
              {formatCurrency(totalPartnerPayouts)}
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-900/20 flex items-center justify-center text-indigo-600">
            <Users className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Main Grid: Projects List & Partners Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-4 gap-6">
        {/* Completed Projects Table */}
        <div className="xl:col-span-3 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-4 bg-gray-50/50 dark:bg-gray-900/50">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Project Profit Allocations</h2>
            
            <div className="flex items-center space-x-3 w-full sm:w-auto">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none min-w-[140px]"
              >
                <option value="all">All Types</option>
                <option value="TURNKEY">Turnkey</option>
                <option value="CONSULTATION">Consultation</option>
              </select>

              <div className="relative w-full max-w-xs">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search projects..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm text-gray-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-700"
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center items-center py-20">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-slate-900 dark:border-white"></div>
            </div>
          ) : filteredProjects.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                <thead className="bg-gray-50 dark:bg-gray-800/50">
                  <tr>
                    <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Project Details</th>
                    <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Net Profit</th>
                    <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Partner Shares</th>
                    <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Payout Amount</th>
                    <th className="px-6 py-4 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800 bg-white dark:bg-gray-900">
                  {filteredProjects.map((proj) => {
                    const totalAllocated = proj.partner_shares.reduce((s, sh) => s + sh.calculated_payout, 0);
                    
                    return (
                      <tr key={proj.project_id} className="hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center space-x-2">
                            <span className="font-bold text-gray-900 dark:text-white">{proj.project_name}</span>
                            {proj.project_type && (
                              <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full ${
                                proj.project_type.toUpperCase() === "TURNKEY"
                                  ? "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300"
                                  : "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300"
                              }`}>
                                {proj.project_type.toUpperCase() === "TURNKEY" ? "Turnkey" : "Consultation"}
                              </span>
                            )}
                            {proj.status && proj.status.toUpperCase() === "CANCELLED" && (
                              <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300">
                                Cancelled
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Client: {proj.client_name}</div>
                          <div className="text-xs text-gray-400 mt-1">
                            Contract: {formatCurrency(proj.revised_contract)} | Spent: {formatCurrency(proj.total_spent)}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-right font-bold text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(proj.net_profit)}
                        </td>
                        <td className="px-6 py-4">
                          {proj.partner_shares.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {proj.partner_shares.map((share) => (
                                <span 
                                  key={share.id} 
                                  className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 border border-purple-100 dark:border-purple-800"
                                >
                                  {share.partner_name} ({formatPercent(share.share_percentage)})
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-gray-400 italic">No partners mapped</span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-right font-black text-indigo-600 dark:text-indigo-400">
                          {formatCurrency(totalAllocated)}
                        </td>
                        <td className="px-6 py-4 text-center">
                          <button
                            onClick={() => handleOpenModal(proj)}
                            className="inline-flex items-center space-x-1 bg-slate-900 hover:bg-slate-950 text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-all"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Map Partners</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-12 text-center text-gray-500 dark:text-gray-400">
              No completed projects found matching the criteria.
            </div>
          )}
        </div>

        {/* Partner Earnings Summary */}
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 shadow-sm space-y-4">
          <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-indigo-600" />
            <span>Partner Earnings</span>
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Total payouts accumulated across all mapped completed projects.
          </p>

          <div className="space-y-3">
            {Object.values(partnerSummaries).length > 0 ? (
              Object.values(partnerSummaries).map((p, idx) => {
                const outstanding = p.totalEarned - p.totalSettled;
                return (
                  <div 
                    key={idx} 
                    className="p-3 bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800 rounded-xl space-y-2"
                  >
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-sm text-gray-800 dark:text-gray-200">{p.name}</span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">{p.projectsCount} project(s)</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs text-gray-500 dark:text-gray-400 pt-1">
                      <div>Earned: <span className="font-semibold text-gray-900 dark:text-white">{formatCurrency(p.totalEarned)}</span></div>
                      <div>Paid: <span className="font-semibold text-gray-900 dark:text-white">{formatCurrency(p.totalSettled)}</span></div>
                    </div>
                    <div className="flex justify-between items-center pt-2 border-t border-gray-100 dark:border-gray-800/80">
                      <div>
                        <div className="text-[10px] uppercase font-bold text-gray-400">Outstanding</div>
                        <div className={`text-sm font-extrabold ${outstanding > 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-gray-500'}`}>
                          {formatCurrency(outstanding)}
                        </div>
                      </div>
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleOpenHistoryModal(p)}
                          className="bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-all"
                          title="Settlement History"
                        >
                          History
                        </button>
                        <button
                          onClick={() => handleOpenSettlementModal(p)}
                          className="bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-all"
                        >
                          Settle Paid
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="text-center text-xs text-gray-400 italic py-6">
                No active partners available
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Map Partners Modal */}
      {isModalOpen && selectedProject && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-250">
          <div className="bg-white dark:bg-gray-900 rounded-2xl max-w-lg w-full border border-gray-200 dark:border-gray-800 overflow-hidden shadow-2xl">
            {/* Modal Header */}
            <div className="p-5 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-800/30">
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Map Partners</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{selectedProject.project_name}</p>
              </div>
              <button 
                onClick={handleCloseModal} 
                className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 space-y-5">
              {/* Existing Mappings list */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">Current Mapped Partners</h4>
                {selectedProject.partner_shares.length > 0 ? (
                  <div className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
                    {selectedProject.partner_shares.map((share) => (
                      <div key={share.id} className="flex justify-between items-center p-3 bg-gray-50/50 dark:bg-gray-900/30">
                        <div>
                          <div className="font-bold text-sm text-gray-900 dark:text-white">{share.partner_name}</div>
                          <div className="text-xs text-gray-500 dark:text-gray-400">
                            Share: {formatPercent(share.share_percentage)} | Payout: {formatCurrency(share.calculated_payout)}
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteMapping(share.id)}
                          className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-all"
                          title="Remove Partner Share"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-400 italic">No partners mapped to this project yet.</p>
                )}
              </div>

              {/* Add New Mapping Form */}
              <form onSubmit={handleSaveMapping} className="space-y-4 pt-2 border-t border-gray-100 dark:border-gray-800">
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400">Add / Edit Partner Mapping</h4>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Select Partner</label>
                    <select
                      value={formPartnerId}
                      onChange={(e) => setFormPartnerId(e.target.value)}
                      className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                    >
                      <option value="">-- Choose Partner --</option>
                      {data.partners.map(p => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Profit Percentage (%)</label>
                    <div className="relative">
                      <input
                        type="number"
                        placeholder="e.g. 25"
                        step="0.1"
                        min="0"
                        max="100"
                        value={formPercentage}
                        onChange={(e) => setFormPercentage(e.target.value)}
                        className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg pl-3 pr-8 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                      />
                      <Percent className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    className="bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition-all"
                  >
                    Save Mapping
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Record Settlement Modal */}
      {isSettlementModalOpen && selectedPartner && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-250">
          <div className="bg-white dark:bg-gray-900 rounded-2xl max-w-md w-full border border-gray-200 dark:border-gray-800 overflow-hidden shadow-2xl">
            {/* Modal Header */}
            <div className="p-5 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-800/30">
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Record Settlement</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Partner: {selectedPartner.name}</p>
              </div>
              <button 
                onClick={handleCloseSettlementModal} 
                className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <form onSubmit={handleSaveSettlement} className="p-5 space-y-4">
              {/* Outstanding Reference */}
              <div className="p-3 bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/50 rounded-xl flex justify-between items-center">
                <span className="text-xs font-semibold text-indigo-800 dark:text-indigo-300">Outstanding Balance:</span>
                <span className="font-extrabold text-indigo-900 dark:text-white text-base">
                  {formatCurrency(selectedPartner.totalEarned - selectedPartner.totalSettled)}
                </span>
              </div>

              {/* Settlement Amount */}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Settlement Amount paid</label>
                <input
                  type="number"
                  placeholder="Enter amount..."
                  step="0.01"
                  min="0.01"
                  required
                  value={settlementAmount}
                  onChange={(e) => setSettlementAmount(e.target.value)}
                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                />
              </div>

              {/* Date & Ledger Type */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Date Paid</label>
                  <input
                    type="date"
                    required
                    value={settlementDate}
                    onChange={(e) => setSettlementDate(e.target.value)}
                    className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Ledger Type</label>
                  <select
                    value={settlementLedgerType}
                    onChange={(e) => setSettlementLedgerType(e.target.value)}
                    className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                  >
                    <option value="BANK">BANK</option>
                    <option value="CASH">CASH</option>
                  </select>
                </div>
              </div>

              {/* Reference Number */}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Reference Number (optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Chq No, Txn ID..."
                  value={settlementReferenceNumber}
                  onChange={(e) => setSettlementReferenceNumber(e.target.value)}
                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                />
              </div>

              {/* Description */}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Description</label>
                <textarea
                  rows="2"
                  placeholder="Enter details..."
                  value={settlementDescription}
                  onChange={(e) => setSettlementDescription(e.target.value)}
                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-950 dark:text-white focus:ring-2 focus:ring-slate-700 focus:outline-none"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseSettlementModal}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-sm font-semibold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-bold transition-all"
                >
                  Submit Settlement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Settlement History Modal */}
      {isHistoryModalOpen && historyPartner && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-250">
          <div className="bg-white dark:bg-gray-900 rounded-2xl max-w-2xl w-full border border-gray-200 dark:border-gray-800 overflow-hidden shadow-2xl">
            {/* Modal Header */}
            <div className="p-5 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-800/30">
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Settlement History</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Partner: {historyPartner.name}</p>
              </div>
              <button 
                onClick={handleCloseHistoryModal} 
                className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 overflow-y-auto max-h-[60vh]">
              {historyLoading ? (
                <div className="flex justify-center items-center py-10">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-900 dark:border-white"></div>
                </div>
              ) : settlementList.length > 0 ? (
                <div className="overflow-x-auto border border-gray-200 dark:border-gray-800 rounded-xl">
                  <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                    <thead className="bg-gray-50 dark:bg-gray-800/50">
                      <tr>
                        <th className="px-3 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date</th>
                        <th className="px-3 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Amount</th>
                        <th className="px-3 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Ledger</th>
                        <th className="px-3 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Ref No</th>
                        <th className="px-3 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Description</th>
                        <th className="px-3 py-3 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-800 bg-white dark:bg-gray-900">
                      {settlementList.map((sett) => {
                        const isEditing = editingSettlement && editingSettlement.id === sett.id;
                        
                        if (isEditing) {
                          return (
                            <tr key={sett.id} className="bg-indigo-50/30 dark:bg-indigo-950/20">
                              <td className="px-3 py-2">
                                <input
                                  type="date"
                                  required
                                  value={editDate}
                                  onChange={(e) => setEditDate(e.target.value)}
                                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-xs text-gray-950 dark:text-white focus:outline-none"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  required
                                  value={editAmount}
                                  onChange={(e) => setEditAmount(e.target.value)}
                                  className="w-full max-w-[80px] bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-xs text-gray-955 dark:text-white focus:outline-none font-bold"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <select
                                  value={editLedgerType}
                                  onChange={(e) => setEditLedgerType(e.target.value)}
                                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-xs text-gray-950 dark:text-white focus:outline-none"
                                >
                                  <option value="BANK">BANK</option>
                                  <option value="CASH">CASH</option>
                                </select>
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  placeholder="Ref No"
                                  value={editReferenceNumber}
                                  onChange={(e) => setEditReferenceNumber(e.target.value)}
                                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-xs text-gray-950 dark:text-white focus:outline-none"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  placeholder="Description"
                                  value={editDescription}
                                  onChange={(e) => setEditDescription(e.target.value)}
                                  className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-xs text-gray-950 dark:text-white focus:outline-none"
                                />
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="flex justify-end space-x-1">
                                  <button
                                    onClick={handleSaveEditSettlement}
                                    className="text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 font-bold px-1.5 py-0.5 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/20 text-xs"
                                  >
                                    Save
                                  </button>
                                  <button
                                    onClick={handleCancelEdit}
                                    className="text-gray-500 hover:text-gray-700 dark:text-gray-400 px-1.5 py-0.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-xs"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={sett.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/20 text-xs text-gray-700 dark:text-gray-300">
                            <td className="px-3 py-3 font-medium">
                              {new Date(sett.transaction_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </td>
                            <td className="px-3 py-3 font-bold text-gray-900 dark:text-white">
                              {formatCurrency(sett.amount)}
                            </td>
                            <td className="px-3 py-3">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                sett.ledger_type === "BANK" 
                                  ? "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300" 
                                  : "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                              }`}>
                                {sett.ledger_type || "BANK"}
                              </span>
                            </td>
                            <td className="px-3 py-3 truncate max-w-[80px]" title={sett.reference_number}>{sett.reference_number || "-"}</td>
                            <td className="px-3 py-3 truncate max-w-[120px]" title={sett.description}>{sett.description || "-"}</td>
                            <td className="px-3 py-3 text-right">
                              <div className="flex justify-end space-x-1.5">
                                <button
                                  onClick={() => handleStartEdit(sett)}
                                  className="text-blue-600 hover:text-blue-800 dark:text-blue-400 p-1 hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded"
                                  title="Edit"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleDeleteSettlement(sett.id)}
                                  className="text-red-600 hover:text-red-800 dark:text-red-400 p-1 hover:bg-red-50 dark:hover:bg-red-950/30 rounded"
                                  title="Delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-gray-400 italic text-center py-6">No settlement history found for this partner.</p>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-5 border-t border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/30 flex justify-end">
              <button
                onClick={handleCloseHistoryModal}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-semibold transition-all"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PartnerProfitSharing;
