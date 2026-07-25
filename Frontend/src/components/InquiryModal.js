import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X, Calendar, User, Info, DollarSign, Layers, Plus, Search } from "lucide-react";
import CustomerModal from "./CustomerModal";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const InquiryModal = ({ onClose, onSuccess, initialData = null }) => {
  const [formData, setFormData] = useState({
    customer_id: "",
    inquiry_date: new Date().toISOString().split("T")[0],
    project_type: "TURNKEY",
    source: "Social Media",
    reference_by: "",
    approx_budget: "",
    design_charge: "",
    square_foot: "",
    service_requested: "",
    description: "",
    status: "NEW"
  });
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);

  useEffect(() => {
    fetchCustomers();
    if (initialData) {
      setFormData({
        ...initialData,
        inquiry_date: new Date(initialData.inquiry_date).toISOString().split("T")[0],
        approx_budget: initialData.approx_budget?.toString() || "",
        design_charge: initialData.design_charge?.toString() || "",
        square_foot: initialData.square_foot?.toString() || ""
      });
    }
  }, [initialData]);

  const fetchCustomers = async () => {
    try {
      const response = await axios.get(`${API}/customers`);
      setCustomers(response.data);
    } catch (error) {
      toast.error("Failed to load customers");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.customer_id) {
      toast.error("Please select a customer");
      return;
    }

    try {
      setLoading(true);
      const payload = {
        ...formData,
        approx_budget: parseFloat(formData.approx_budget) || 0,
        design_charge: parseFloat(formData.design_charge) || 0,
        square_foot: parseFloat(formData.square_foot) || 0
      };

      if (initialData) {
        await axios.put(`${API}/inquiries/${initialData.id}`, payload);
        toast.success("Inquiry updated successfully");
      } else {
        await axios.post(`${API}/inquiries`, payload);
        toast.success("Inquiry created successfully");
      }
      onSuccess();
      onClose();
    } catch (error) {
      toast.error("Failed to save inquiry");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[95vh] overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col">
        <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-slate-50">
          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Info className="w-6 h-6 text-slate-700" /> 
              {initialData ? "Edit Inquiry Details" : "New Inquiry Details"}
            </h2>
            <p className="text-xs text-slate-500 font-medium mt-1">Capture requirements and project scope from leads</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white rounded-full transition-colors">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Customer Selection */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Select Customer *</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <User className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                  <select
                    required
                    value={formData.customer_id}
                    onChange={(e) => setFormData({ ...formData, customer_id: e.target.value })}
                    className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium appearance-none"
                  >
                    <option value="">Choose a customer...</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name} {c.contact_number ? `(${c.contact_number})` : ''}</option>)}
                  </select>
                </div>
                <button 
                  type="button" 
                  onClick={() => setShowCustomerModal(true)}
                  className="p-2 bg-slate-100 text-slate-900 rounded-xl hover:bg-slate-200 transition-colors border border-slate-200"
                  title="Add New Customer"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Inquiry Date */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Inquiry Date *</label>
              <div className="relative">
                <Calendar className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                <input
                  type="date"
                  required
                  value={formData.inquiry_date}
                  onChange={(e) => setFormData({ ...formData, inquiry_date: e.target.value })}
                  className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
                />
              </div>
            </div>

            {/* Project Type */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Project Type *</label>
              <select
                value={formData.project_type}
                onChange={(e) => setFormData({ ...formData, project_type: e.target.value })}
                className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
              >
                <option value="TURNKEY">Turnkey Project</option>
                <option value="CONSULTATION">Consultation-based Project</option>
              </select>
            </div>

            {/* Source */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Source / Channel</label>
              <select
                value={formData.source}
                onChange={(e) => setFormData({ ...formData, source: e.target.value })}
                className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
              >
                <option value="Social Media">Social Media</option>
                <option value="Walk-in">Walk-in</option>
                <option value="Reference">Reference</option>
                <option value="Website">Website</option>
                <option value="Other">Other</option>
              </select>
            </div>

            {/* Reference By */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Reference By</label>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                <input
                  type="text"
                  value={formData.reference_by}
                  onChange={(e) => setFormData({ ...formData, reference_by: e.target.value })}
                  placeholder="Referred by..."
                  className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
                />
              </div>
            </div>

            {/* Approx Budget */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Approx Budget (₹)</label>
              <div className="relative">
                <DollarSign className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                <input
                  type="number"
                  value={formData.approx_budget}
                  onChange={(e) => setFormData({ ...formData, approx_budget: e.target.value })}
                  placeholder="e.g. 500000"
                  className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
                />
              </div>
            </div>

            {/* Design Charge */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Design Charge (₹)</label>
              <div className="relative">
                <DollarSign className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                <input
                  type="number"
                  value={formData.design_charge}
                  onChange={(e) => setFormData({ ...formData, design_charge: e.target.value })}
                  placeholder="e.g. 25000"
                  className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
                />
              </div>
            </div>

            {/* Square Foot */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Square Foot</label>
              <div className="relative">
                <Layers className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                <input
                  type="number"
                  value={formData.square_foot}
                  onChange={(e) => setFormData({ ...formData, square_foot: e.target.value })}
                  placeholder="e.g. 1200"
                  className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Product/Service Requested</label>
            <input
              type="text"
              value={formData.service_requested}
              onChange={(e) => setFormData({ ...formData, service_requested: e.target.value })}
              placeholder="e.g. Engineering Design Services, Interior Renovation"
              className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Detailed Description / Notes</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Notes, requirements, and background info..."
              rows="4"
              className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all font-medium resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase mb-1 tracking-wider">Current Status</label>
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              {["NEW", "CONTACTED", "PROPOSAL_SENT", "NEGOTIATION", "CONVERTED", "LOST"].map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFormData({ ...formData, status: st })}
                  className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase transition-all border ${
                    formData.status === st 
                      ? 'bg-slate-900 text-white border-slate-900 scale-105 shadow-md' 
                      : 'bg-white text-slate-500 border-gray-200 hover:border-slate-400'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        </form>

        <div className="p-6 border-t border-gray-100 flex gap-3 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-6 py-3 bg-white border border-gray-200 text-gray-700 rounded-xl font-bold hover:bg-gray-100 transition-all active:scale-95 shadow-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading}
            className="flex-1 px-6 py-3 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-950 transition-all active:scale-95 disabled:opacity-50 shadow-lg shadow-slate-900/20"
          >
            {loading ? "Saving..." : initialData ? "Update Inquiry" : "Save Inquiry"}
          </button>
        </div>
      </div>

      {showCustomerModal && (
        <CustomerModal 
          onClose={() => setShowCustomerModal(false)} 
          onSuccess={(newCust) => {
            fetchCustomers();
            setFormData({ ...formData, customer_id: newCust.id });
          }}
        />
      )}
    </div>
  );
};

export default InquiryModal;
