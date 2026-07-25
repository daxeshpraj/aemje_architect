import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X, Target } from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const toLocalDatetimeString = (dateObj) => {
  if (!dateObj) return "";
  const d = new Date(dateObj);
  if (isNaN(d.getTime())) return "";
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const CustomerPaymentModal = ({ payment, projects, onClose }) => {
  const [formData, setFormData] = useState({
    project_id: "",
    scope_id: "",
    amount: "",
    payment_date: toLocalDatetimeString(new Date()),
    payment_mode: "BANK_TRANSFER",
    description: "",
    receipt_number: ""
  });
  
  const [availableScopes, setAvailableScopes] = useState([]);

  useEffect(() => {
    if (payment) {
      setFormData({
        project_id: payment.project_id,
        scope_id: payment.scope_id || "",
        amount: payment.amount.toString(),
        payment_date: toLocalDatetimeString(payment.payment_date),
        payment_mode: payment.payment_mode,
        description: payment.description || "",
        receipt_number: payment.receipt_number || ""
      });
    }
  }, [payment]);

  useEffect(() => {
    if (formData.project_id) {
        const selectedProject = projects.find(p => p.id === formData.project_id);
        if (selectedProject && selectedProject.scopes) {
            setAvailableScopes(selectedProject.scopes);
        } else {
            setAvailableScopes([]);
        }
    } else {
        setAvailableScopes([]);
    }
  }, [formData.project_id, projects]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.project_id) {
      toast.error("Please select a project");
      return;
    }
    try {
      const payload = {
        ...formData,
        amount: parseFloat(formData.amount),
        payment_date: new Date(formData.payment_date).toISOString(),
        scope_id: formData.scope_id || null
      };
      if (payment) {
        await axios.put(`${API}/customer-payments/${payment.id}`, payload);
        toast.success("Payment updated");
      } else {
        await axios.post(`${API}/customer-payments`, payload);
        toast.success("Payment recorded");
      }
      onClose();
    } catch (error) {
      toast.error("Failed to save payment");
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b">
          <h2 className="text-xl font-bold">{payment ? "Edit" : "Record"} Client Payment</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 transition-colors"><X className="w-6 h-6" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Project *</label>
                <select required value={formData.project_id} onChange={(e) => setFormData({ ...formData, project_id: e.target.value, scope_id: "" })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm">
                  <option value="">Select Project</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{p.name} - {p.client_name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1 flex items-center gap-1">
                   <Target className="w-3 h-3" /> Payment For (Scope)
                </label>
                <select 
                  value={formData.scope_id} 
                  onChange={(e) => setFormData({ ...formData, scope_id: e.target.value })} 
                  className={`w-full px-4 py-2 bg-gray-50 border rounded-lg text-sm transition-all ${availableScopes.length > 0 ? 'border-slate-300 ring-2 ring-slate-100' : 'border-gray-200 opacity-50'}`}
                  disabled={availableScopes.length === 0}
                >
                  <option value="">General Payment / Full Project</option>
                  {availableScopes.map(s => (
                    <option key={s.id} value={s.id}>{s.name} (Contract: ₹{s.contract_amount})</option>
                  ))}
                </select>
                {availableScopes.length === 0 && formData.project_id && (
                  <p className="text-[10px] text-gray-400 mt-1 italic">No sub-project bifurcation defined for this project.</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Amount (₹) *</label>
                <input type="number" required step="0.01" value={formData.amount} onChange={(e) => setFormData({ ...formData, amount: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-bold text-slate-900" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Payment Date & Time *</label>
                <input type="datetime-local" required value={formData.payment_date} onChange={(e) => setFormData({ ...formData, payment_date: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Payment Mode *</label>
                <select value={formData.payment_mode} onChange={(e) => setFormData({ ...formData, payment_mode: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm">
                  <option value="CASH">Cash</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="CREDIT_CARD">Credit Card</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Receipt Number</label>
                <input type="text" value={formData.receipt_number} onChange={(e) => setFormData({ ...formData, receipt_number: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" placeholder="e.g. REC-1029" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description / Notes</label>
              <textarea rows="3" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" placeholder="e.g., 30% advance payment, milestone payment..." />
            </div>
          </div>

          <div className="flex justify-end space-x-3 pt-4 border-t border-gray-100">
            <button type="button" onClick={onClose} className="px-6 py-2 border border-gray-200 rounded-lg text-sm font-bold text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
            <button type="submit" className="px-8 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-950 shadow-lg shadow-slate-900/20 text-sm font-bold transition-all transform active:scale-95">
              {payment ? "Update Payment" : "Record Payment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CustomerPaymentModal;
