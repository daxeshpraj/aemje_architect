import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X, Plus, Search, RefreshCcw, Edit2, Trash2, User, Phone, Mail, MapPin } from "lucide-react";
import CustomerModal from "./CustomerModal";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const CustomerMasterModal = ({ onClose, initialCustomerId = null }) => {
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");

  useEffect(() => {
    fetchCustomers();
  }, []);

  useEffect(() => {
    if (!initialCustomerId || loading || !customers.length) return;
    const customer = customers.find((c) => c.id === initialCustomerId);
    if (customer) {
      setEditingCustomer(customer);
      setIsModalOpen(true);
    }
  }, [initialCustomerId, customers, loading]);

  const fetchCustomers = async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API}/customers`);
      setCustomers(response.data);
    } catch (error) {
      toast.error("Failed to load customers");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Are you sure you want to delete this customer? This may affect linked inquiries.")) return;
    try {
      await axios.delete(`${API}/customers/${id}`);
      toast.success("Customer deleted successfully");
      fetchCustomers();
    } catch (error) {
      toast.error("Failed to delete customer");
    }
  };

  const filteredCustomers = customers.filter(c => 
    c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.contact_number?.includes(searchTerm) ||
    c.email?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[70] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-slate-50">
          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <User className="w-6 h-6 text-slate-700" /> Customer Master
            </h2>
            <p className="text-xs text-slate-500 font-medium mt-1">Manage your clients and their contact details</p>
          </div>
          <div className="flex items-center gap-3">
             <button 
                onClick={fetchCustomers} 
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-white transition-all"
              >
                <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button 
                onClick={() => { setEditingCustomer(null); setIsModalOpen(true); }}
                className="bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-950 flex items-center gap-2 font-bold text-sm"
              >
                <Plus className="w-4 h-4" /> Add New
              </button>
              <button onClick={onClose} className="p-2 hover:bg-white rounded-full transition-colors ml-2">
                <X className="w-5 h-5 text-gray-500" />
              </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto flex-1 flex flex-col gap-6">
          {/* Search */}
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input 
              type="text" 
              placeholder="Search by name, phone or email..." 
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-slate-900 outline-none transition-all text-sm font-medium"
            />
          </div>

          {/* List */}
          {loading && customers.length === 0 ? (
            <div className="flex justify-center py-20">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900"></div>
            </div>
          ) : filteredCustomers.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCustomers.map((c) => (
                <div key={c.id} className="bg-white rounded-xl border border-slate-100 shadow-sm hover:shadow-md transition-all overflow-hidden group">
                  <div className="p-4 space-y-3">
                    <div className="flex justify-between items-start">
                      <div className="w-10 h-10 bg-slate-100 rounded-lg flex items-center justify-center group-hover:bg-slate-900 group-hover:text-white transition-all duration-300">
                        <User className="w-5 h-5" />
                      </div>
                      <div className="flex gap-1">
                        <button 
                          onClick={() => { setEditingCustomer(c); setIsModalOpen(true); }}
                          className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button 
                          onClick={() => handleDelete(c.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-base font-black text-slate-900 leading-tight">{c.name}</h3>
                      <div className="space-y-1.5 mt-2">
                        {c.contact_number && (
                          <p className="text-xs text-slate-600 flex items-center gap-2">
                            <Phone className="w-3 h-3 text-slate-400" /> {c.contact_number}
                          </p>
                        )}
                        {c.email && (
                          <p className="text-xs text-slate-600 flex items-center gap-2">
                            <Mail className="w-3 h-3 text-slate-400" /> {c.email}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-slate-50 rounded-2xl p-20 text-center border-2 border-dashed border-slate-200">
               <User className="w-10 h-10 text-slate-200 mx-auto mb-4" />
               <h3 className="text-lg font-bold text-slate-900">No customers found</h3>
            </div>
          )}
        </div>

        <div className="p-6 border-t bg-slate-50 flex justify-end">
          <button onClick={onClose} className="px-10 py-2 bg-white border border-gray-200 rounded-lg text-sm font-bold text-slate-700 hover:bg-gray-100 shadow-sm transition-all">Close Manager</button>
        </div>
      </div>

      {isModalOpen && (
        <CustomerModal 
          onClose={() => setIsModalOpen(false)} 
          onSuccess={fetchCustomers} 
          initialData={editingCustomer} 
        />
      )}
    </div>
  );
};

export default CustomerMasterModal;
