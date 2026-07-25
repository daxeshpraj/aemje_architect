import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X } from "lucide-react";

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

const VendorPaymentModal = ({ payment, vendors, projects, onClose }) => {
  const [formData, setFormData] = useState({
    vendor_id: "",
    project_id: "",
    amount: "",
    payment_date: toLocalDatetimeString(new Date()),
    payment_mode: "BANK_TRANSFER",
    description: "",
    invoice_number: ""
  });
  const [vendorTypes, setVendorTypes] = useState([]);

  useEffect(() => {
    if (payment) {
      setFormData({
        vendor_id: payment.vendor_id,
        project_id: payment.project_id,
        amount: payment.amount.toString(),
        payment_date: toLocalDatetimeString(payment.payment_date),
        payment_mode: payment.payment_mode,
        description: payment.description || "",
        invoice_number: payment.invoice_number || ""
      });
    }
  }, [payment]);

  useEffect(() => {
    const fetchVendorTypes = async () => {
      try {
        const response = await axios.get(`${API}/masters/vendor-types`);
        setVendorTypes(response.data);
      } catch (error) {
        console.error("Error fetching vendor types:", error);
      }
    };
    fetchVendorTypes();
  }, []);

  const getVendorTypeName = (id) => {
    const type = vendorTypes.find(t => t.id === id);
    return type ? type.name : "";
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.vendor_id || !formData.project_id) {
      toast.error("Please select vendor and project");
      return;
    }
    try {
      const payload = {
        ...formData,
        amount: parseFloat(formData.amount),
        payment_date: new Date(formData.payment_date).toISOString()
      };
      if (payment) {
        await axios.put(`${API}/vendor-payments/${payment.id}`, payload);
        toast.success("Payment updated");
      } else {
        await axios.post(`${API}/vendor-payments`, payload);
        toast.success("Payment recorded");
      }
      onClose();
    } catch (error) {
      toast.error("Failed to save payment");
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b">
          <h2 className="text-xl font-bold">{payment ? "Edit" : "Record"} Vendor Payment</h2>
          <button onClick={onClose}><X className="w-6 h-6" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Project *</label>
            <select required value={formData.project_id} onChange={(e) => setFormData({ ...formData, project_id: e.target.value })} className="w-full px-4 py-2 border rounded-lg">
              <option value="">Select Project</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name} - {p.client_name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Vendor *</label>
            <select required value={formData.vendor_id} onChange={(e) => setFormData({ ...formData, vendor_id: e.target.value })} className="w-full px-4 py-2 border rounded-lg">
              <option value="">Select Vendor</option>
              {vendors.map(v => {
                const typeName = getVendorTypeName(v.vendor_type_id);
                return (
                  <option key={v.id} value={v.id}>
                    {v.name} {typeName ? `(${typeName})` : ""}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Amount (₹) *</label>
              <input type="number" required step="0.01" value={formData.amount} onChange={(e) => setFormData({ ...formData, amount: e.target.value })} className="w-full px-4 py-2 border rounded-lg" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Payment Date & Time *</label>
              <input type="datetime-local" required value={formData.payment_date} onChange={(e) => setFormData({ ...formData, payment_date: e.target.value })} className="w-full px-4 py-2 border rounded-lg" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Payment Mode *</label>
              <select value={formData.payment_mode} onChange={(e) => setFormData({ ...formData, payment_mode: e.target.value })} className="w-full px-4 py-2 border rounded-lg">
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="CHEQUE">Cheque</option>
                <option value="CREDIT_CARD">Credit Card</option>
                <option value="UPI">UPI</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Invoice Number</label>
              <input type="text" value={formData.invoice_number} onChange={(e) => setFormData({ ...formData, invoice_number: e.target.value })} className="w-full px-4 py-2 border rounded-lg" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Description</label>
            <textarea rows="3" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} className="w-full px-4 py-2 border rounded-lg" placeholder="Work description..." />
          </div>
          <div className="flex justify-end space-x-3 pt-4">
            <button type="button" onClick={onClose} className="px-4 py-2 border rounded-lg">Cancel</button>
            <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-950">{payment ? "Update" : "Record Payment"}</button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default VendorPaymentModal;
