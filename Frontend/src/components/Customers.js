import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Plus, Search, RefreshCcw, Edit2, Trash2, User, Phone, Mail, MapPin, MessageSquare } from "lucide-react";
import CustomerModal from "./CustomerModal";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const Customers = ({ onNavigate }) => {
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");

  useEffect(() => {
    fetchCustomers();
  }, []);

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
      toast.error("Failed to delete customer. Ensure they are not linked to any inquiries.");
    }
  };

  const filteredCustomers = customers.filter(c => 
    c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.contact_number?.includes(searchTerm) ||
    c.email?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">Customer Master</h1>
          <p className="text-sm text-slate-500 font-medium mt-1">Manage your clients and their contact details</p>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={fetchCustomers} 
            className="p-2.5 text-slate-500 hover:text-slate-900 rounded-xl hover:bg-slate-100 transition-all"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button 
            onClick={() => { setEditingCustomer(null); setIsModalOpen(true); }}
            className="bg-slate-900 text-white px-6 py-2.5 rounded-xl hover:bg-slate-950 flex items-center gap-2 shadow-xl shadow-slate-900/20 font-bold transition-all active:scale-95"
          >
            <Plus className="w-5 h-5" /> Add Customer
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-sm">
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
      </div>

      {/* Customer List */}
      {loading ? (
        <div className="flex justify-center py-20">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900"></div>
        </div>
      ) : filteredCustomers.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredCustomers.map((c) => (
            <div key={c.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-all overflow-hidden group">
              <div className="p-6 space-y-4">
                <div className="flex justify-between items-start">
                  <div className="w-12 h-12 bg-slate-100 rounded-xl flex items-center justify-center group-hover:bg-slate-900 group-hover:text-white transition-all duration-300">
                    <User className="w-6 h-6" />
                  </div>
                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button 
                      onClick={() => { setEditingCustomer(c); setIsModalOpen(true); }}
                      className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={() => handleDelete(c.id)}
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <h3 className="text-xl font-black text-slate-900 leading-tight">{c.name}</h3>
                  <div className="space-y-2 mt-4">
                    {c.contact_number && (
                      <p className="text-sm text-slate-600 flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-slate-400" /> {c.contact_number}
                      </p>
                    )}
                    {c.email && (
                      <p className="text-sm text-slate-600 flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-slate-400" /> {c.email}
                      </p>
                    )}
                    {c.address && (
                      <p className="text-xs text-slate-500 flex items-start gap-2 italic line-clamp-2">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" /> {c.address}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-50 flex justify-end">
                   <button 
                     onClick={() => onNavigate('inquiries')}
                     className="text-[10px] font-black text-slate-400 uppercase tracking-widest hover:text-slate-900 flex items-center gap-1 transition-colors"
                   >
                     <MessageSquare className="w-3 h-3" /> View Inquiries
                   </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white rounded-3xl border-2 border-dashed border-slate-100 p-20 text-center">
           <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-6">
              <User className="w-8 h-8 text-slate-200" />
           </div>
           <h3 className="text-xl font-bold text-slate-900">No customers found</h3>
           <p className="text-slate-500 mt-2 max-w-xs mx-auto">Start by adding your first customer to build your client database.</p>
           <button 
             onClick={() => { setEditingCustomer(null); setIsModalOpen(true); }}
             className="mt-8 bg-slate-900 text-white px-8 py-3 rounded-2xl font-bold hover:bg-slate-950 transition-all active:scale-95 shadow-lg shadow-slate-900/20"
           >
             Add Customer
           </button>
        </div>
      )}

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

export default Customers;
