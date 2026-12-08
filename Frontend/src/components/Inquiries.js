import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Plus, Search, Filter, RefreshCcw, Edit2, Trash2, Calendar, User, Phone, Briefcase, ChevronRight, Tag, Clock, Users, FileText, Download } from "lucide-react";
import InquiryModal from "./InquiryModal";
import CustomerMasterModal from "./CustomerMasterModal";
import { generateInquiryPDF } from "../utils/pdfGenerator";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const Inquiries = ({ openTarget, onOpenTargetConsumed }) => {
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCustomerMasterOpen, setIsCustomerMasterOpen] = useState(false);
  const [editingInquiry, setEditingInquiry] = useState(null);
  const [openCustomerId, setOpenCustomerId] = useState(null);
  
  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterType, setFilterType] = useState("all");

  useEffect(() => {
    fetchInquiries();
  }, []);

  useEffect(() => {
    if (!openTarget || openTarget.page !== "inquiries" || loading) return;
    if (openTarget.modal === "inquiry" && openTarget.id) {
      const inquiry = inquiries.find((i) => i.id === openTarget.id);
      if (inquiry) {
        setEditingInquiry(inquiry);
        setIsModalOpen(true);
      }
      onOpenTargetConsumed?.();
    } else if (openTarget.modal === "customer" && openTarget.id) {
      setOpenCustomerId(openTarget.id);
      setIsCustomerMasterOpen(true);
      onOpenTargetConsumed?.();
    }
  }, [openTarget, inquiries, loading]);

  const fetchInquiries = async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API}/inquiries`);
      setInquiries(response.data);
    } catch (error) {
      toast.error("Failed to load inquiries");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Are you sure you want to delete this inquiry?")) return;
    try {
      await axios.delete(`${API}/inquiries/${id}`);
      toast.success("Inquiry deleted successfully");
      fetchInquiries();
    } catch (error) {
      toast.error("Failed to delete inquiry");
    }
  };

  const handleStatusChange = async (id, newStatus) => {
    try {
      const inquiry = inquiries.find(i => i.id === id);
      if (!inquiry) return;

      const updatedData = { ...inquiry, status: newStatus };
      await axios.put(`${API}/inquiries/${id}`, updatedData);
      toast.success("Status updated");
      fetchInquiries();
    } catch (error) {
      toast.error("Failed to update status");
    }
  };

  const filteredInquiries = inquiries.filter(inc => {
    const matchesSearch = 
      inc.customer?.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inc.customer?.contact_number?.includes(searchTerm) ||
      inc.service_requested?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inc.source?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (inc.reference_by && inc.reference_by.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesStatus = filterStatus === "all" || inc.status === filterStatus;
    const matchesType = filterType === "all" || inc.project_type === filterType;
    return matchesSearch && matchesStatus && matchesType;
  });

  const getStatusColor = (status) => {
    switch (status) {
      case "NEW": return "bg-blue-100 text-blue-700";
      case "CONTACTED": return "bg-yellow-100 text-yellow-700";
      case "PROPOSAL_SENT": return "bg-purple-100 text-purple-700";
      case "NEGOTIATION": return "bg-orange-100 text-orange-700";
      case "CONVERTED": return "bg-green-100 text-green-700";
      case "LOST": return "bg-red-100 text-red-700";
      default: return "bg-gray-100 text-gray-700";
    }
  };

  const formatDate = (dateStr) => {
    return new Date(dateStr).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">Project Inquiries</h1>
          <p className="text-sm text-slate-500 font-medium mt-1">Manage and track your project leads and conversions</p>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={fetchInquiries} 
            className="p-2.5 text-slate-500 hover:text-slate-900 rounded-xl hover:bg-slate-100 transition-all active:rotate-180 duration-500"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button 
            onClick={() => setIsCustomerMasterOpen(true)}
            className="bg-white border border-slate-200 text-slate-700 px-5 py-2.5 rounded-xl hover:bg-slate-50 flex items-center gap-2 font-bold shadow-sm transition-all active:scale-95"
          >
            <Users className="w-5 h-5 text-slate-500" /> Manage Customers
          </button>
          <button 
            onClick={() => { setEditingInquiry(null); setIsModalOpen(true); }}
            className="bg-slate-900 text-white px-6 py-2.5 rounded-xl hover:bg-slate-950 flex items-center gap-2 shadow-xl shadow-slate-900/20 font-bold transition-all active:scale-95"
          >
            <Plus className="w-5 h-5" /> New Inquiry
          </button>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
         <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total leads</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{inquiries.length}</p>
         </div>
         <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm border-l-4 border-l-blue-500">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">New / Active</p>
            <p className="text-2xl font-black text-blue-600 mt-1">{inquiries.filter(i => ["NEW", "CONTACTED", "NEGOTIATION"].includes(i.status)).length}</p>
         </div>
         <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm border-l-4 border-l-green-500">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Converted</p>
            <p className="text-2xl font-black text-green-600 mt-1">{inquiries.filter(i => i.status === "CONVERTED").length}</p>
         </div>
         <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm border-l-4 border-l-purple-500">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Proposal Sent</p>
            <p className="text-2xl font-black text-purple-600 mt-1">{inquiries.filter(i => i.status === "PROPOSAL_SENT").length}</p>
         </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-sm flex flex-wrap items-center gap-4">
        <div className="relative flex-1 min-w-[300px]">
          <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
          <input 
            type="text" 
            placeholder="Search by customer name or service..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all text-sm font-medium"
          />
        </div>
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-slate-400" />
          <select 
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-700 outline-none"
          >
            <option value="all">All Status</option>
            <option value="NEW">New</option>
            <option value="CONTACTED">Contacted</option>
            <option value="PROPOSAL_SENT">Proposal Sent</option>
            <option value="NEGOTIATION">Negotiation</option>
            <option value="CONVERTED">Converted</option>
            <option value="LOST">Lost</option>
          </select>
          <select 
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-700 outline-none"
          >
            <option value="all">All Types</option>
            <option value="TURNKEY">Turnkey</option>
            <option value="CONSULTATION">Consultation</option>
          </select>
        </div>
      </div>

      {/* Leads Grid/List */}
      {loading ? (
        <div className="flex justify-center py-20">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900"></div>
        </div>
      ) : filteredInquiries.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredInquiries.map((inc) => (
            <div key={inc.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-all overflow-hidden group flex flex-col">
              <div className="p-5 space-y-4 flex-1">
                <div className="flex justify-between items-start">
                  <select 
                    value={inc.status}
                    onChange={(e) => handleStatusChange(inc.id, e.target.value)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider outline-none border-none cursor-pointer appearance-none ${getStatusColor(inc.status)}`}
                  >
                    <option value="NEW">New</option>
                    <option value="CONTACTED">Contacted</option>
                    <option value="PROPOSAL_SENT">Proposal Sent</option>
                    <option value="NEGOTIATION">Negotiation</option>
                    <option value="CONVERTED">Converted</option>
                    <option value="LOST">Lost</option>
                  </select>
                  <div className="flex gap-1">
                    <button 
                      onClick={() => generateInquiryPDF(inc)}
                      className="p-2 text-slate-400 hover:text-slate-900 hover:bg-slate-50 rounded-lg transition-colors"
                      title="Export PDF"
                    >
                      <FileText className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={() => { setEditingInquiry(inc); setIsModalOpen(true); }}
                      className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={() => handleDelete(inc.id)}
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-black text-slate-900 leading-tight group-hover:text-slate-700 transition-colors">
                    {inc.customer?.name || "Unknown Customer"}
                  </h3>
                  <p className="text-xs text-slate-500 font-bold mt-1 flex items-center gap-1">
                    <Briefcase className="w-3 h-3" /> {inc.service_requested || "General Inquiry"}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2">
                   <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Project Type</p>
                      <p className="text-xs font-bold text-slate-700">{inc.project_type === 'TURNKEY' ? 'Turnkey' : 'Consultation'}</p>
                   </div>
                   <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Est. Budget</p>
                      <p className="text-xs font-black text-slate-900">₹{inc.approx_budget?.toLocaleString('en-IN')}</p>
                   </div>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-50">
                   <div className="flex items-center gap-2 text-slate-500">
                      <Calendar className="w-3.5 h-3.5" />
                      <span className="text-[10px] font-bold">{formatDate(inc.inquiry_date)}</span>
                   </div>
                   <div className="flex items-center gap-2 text-slate-500">
                      <Clock className="w-3.5 h-3.5" />
                      <span className="text-[10px] font-bold">
                        {inc.source}{inc.reference_by ? ` - ${inc.reference_by}` : ''}
                      </span>
                   </div>
                </div>
              </div>
              
              {inc.description && (
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-100">
                   <p className="text-[10px] text-slate-500 italic line-clamp-2">"{inc.description}"</p>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white rounded-3xl border-2 border-dashed border-slate-100 p-20 text-center">
           <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-6">
              <Search className="w-8 h-8 text-slate-200" />
           </div>
           <h3 className="text-xl font-bold text-slate-900">No inquiries found</h3>
           <p className="text-slate-500 mt-2 max-w-xs mx-auto">Start by adding your first project lead to track your potential projects.</p>
           <button 
             onClick={() => { setEditingInquiry(null); setIsModalOpen(true); }}
             className="mt-8 bg-slate-900 text-white px-8 py-3 rounded-2xl font-bold hover:bg-slate-950 transition-all active:scale-95 shadow-lg shadow-slate-900/20"
           >
             Add Inquiry
           </button>
        </div>
      )}

      {isModalOpen && (
        <InquiryModal 
          onClose={() => setIsModalOpen(false)} 
          onSuccess={fetchInquiries} 
          initialData={editingInquiry} 
        />
      )}
      {isCustomerMasterOpen && (
        <CustomerMasterModal 
          onClose={() => { setIsCustomerMasterOpen(false); setOpenCustomerId(null); }}
          initialCustomerId={openCustomerId}
        />
      )}
    </div>
  );
};

export default Inquiries;
