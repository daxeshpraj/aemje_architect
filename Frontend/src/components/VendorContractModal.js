import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X, Plus, Trash2, Briefcase, Edit2, Check } from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const VendorContractModal = ({ vendors, projects, onClose }) => {
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [newContract, setNewContract] = useState({
    vendor_id: "",
    project_id: "",
    contract_amount: "",
    status: "ACTIVE"
  });

  useEffect(() => {
    fetchContracts();
  }, []);

  const fetchContracts = async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API}/vendor-contracts`);
      setContracts(response.data);
    } catch (error) {
      toast.error("Failed to load contracts");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateOrUpdate = async (e) => {
    e.preventDefault();
    if (!newContract.vendor_id || !newContract.project_id || !newContract.contract_amount) {
      toast.error("Please fill all fields");
      return;
    }
    try {
      const payload = {
        ...newContract,
        contract_amount: parseFloat(newContract.contract_amount)
      };

      if (editingId) {
        await axios.put(`${API}/vendor-contracts/${editingId}`, payload);
        toast.success("Contract updated");
      } else {
        await axios.post(`${API}/vendor-contracts`, payload);
        toast.success("Contract added");
      }
      
      setNewContract({ vendor_id: "", project_id: "", contract_amount: "", status: "ACTIVE" });
      setEditingId(null);
      fetchContracts();
    } catch (error) {
      toast.error(editingId ? "Failed to update contract" : "Failed to add contract");
    }
  };

  const handleEdit = (contract) => {
    setEditingId(contract.id);
    setNewContract({
      vendor_id: contract.vendor_id,
      project_id: contract.project_id,
      contract_amount: contract.contract_amount.toString(),
      status: contract.status
    });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setNewContract({ vendor_id: "", project_id: "", contract_amount: "", status: "ACTIVE" });
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Delete this contract?")) return;
    try {
      await axios.delete(`${API}/vendor-contracts/${id}`);
      toast.success("Contract deleted");
      fetchContracts();
    } catch (error) {
      toast.error("Failed to delete contract");
    }
  };
  
  const getVendorName = (id) => vendors.find(v => v.id === id)?.name || 'Unknown';
  const getProjectName = (id) => projects.find(p => p.id === id)?.name || 'Unknown';

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col">
        <div className="flex justify-between items-center p-6 border-b">
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Briefcase className="w-6 h-6 text-slate-700" /> Agency Work Contracts Management
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 transition-colors"><X className="w-6 h-6" /></button>
        </div>
        
        <div className="p-6 overflow-y-auto flex-1">
          {/* Form */}
          <form onSubmit={handleCreateOrUpdate} className={`p-4 rounded-xl border mb-6 transition-all ${editingId ? 'bg-blue-50 border-blue-200' : 'bg-slate-50 border-slate-200'}`}>
            <h3 className="text-sm font-bold text-slate-700 uppercase mb-4 tracking-wider">
              {editingId ? "Edit Work Contract" : "Add New Work Contract"}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Agency / Vendor</label>
                <select 
                  value={newContract.vendor_id} 
                  onChange={(e) => setNewContract({...newContract, vendor_id: e.target.value})}
                  className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm"
                >
                  <option value="">Select Vendor</option>
                  {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Project</label>
                <select 
                  value={newContract.project_id} 
                  onChange={(e) => setNewContract({...newContract, project_id: e.target.value})}
                  className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm"
                >
                  <option value="">Select Project</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Contract Amount (₹)</label>
                <input 
                  type="number" 
                  value={newContract.contract_amount}
                  onChange={(e) => setNewContract({...newContract, contract_amount: e.target.value})}
                  placeholder="e.g. 50000"
                  className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-bold"
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className={`flex-1 ${editingId ? 'bg-blue-600 hover:bg-blue-700' : 'bg-slate-900 hover:bg-slate-950'} text-white px-4 py-2 rounded-lg font-bold text-sm h-[38px] flex items-center justify-center gap-2 transition-colors shadow-sm`}>
                  {editingId ? <><Check className="w-4 h-4" /> Save</> : <><Plus className="w-4 h-4" /> Add</>}
                </button>
                {editingId && (
                  <button type="button" onClick={handleCancelEdit} className="bg-white border border-gray-200 text-gray-600 px-4 py-2 rounded-lg font-bold text-sm h-[38px] hover:bg-gray-50">
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* List */}
          <div className="space-y-4">
             <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wider">Active Contracts</h3>
             {loading && contracts.length === 0 ? (
                 <div className="text-center py-12 text-gray-400 font-medium">Loading contracts...</div>
             ) : contracts.length > 0 ? (
                 <div className="border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                    <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                            <tr>
                                <th className="px-6 py-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-widest">Agency / Vendor</th>
                                <th className="px-6 py-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-widest">Project Name</th>
                                <th className="px-6 py-4 text-right text-[10px] font-bold text-gray-500 uppercase tracking-widest">Contract Amt</th>
                                <th className="px-6 py-4 text-center text-[10px] font-bold text-gray-500 uppercase tracking-widest">Status</th>
                                <th className="px-6 py-4 text-right text-[10px] font-bold text-gray-500 uppercase tracking-widest">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-100">
                            {contracts.map(c => (
                                <tr key={c.id} className={`hover:bg-slate-50 transition-colors text-sm ${editingId === c.id ? 'bg-blue-50/50' : ''}`}>
                                    <td className="px-6 py-4 font-bold text-slate-900">{getVendorName(c.vendor_id)}</td>
                                    <td className="px-6 py-4 text-slate-600">{getProjectName(c.project_id)}</td>
                                    <td className="px-6 py-4 text-right font-black text-slate-900">₹{c.contract_amount.toLocaleString('en-IN')}</td>
                                    <td className="px-6 py-4 text-center">
                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${c.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'}`}>
                                            {c.status}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4 text-right">
                                        <div className="flex justify-end gap-2">
                                          <button onClick={() => handleEdit(c)} className="p-1.5 text-blue-500 hover:bg-blue-50 rounded transition-colors" title="Edit Contract">
                                              <Edit2 className="w-4 h-4" />
                                          </button>
                                          <button onClick={() => handleDelete(c.id)} className="p-1.5 text-red-400 hover:bg-red-50 rounded transition-colors" title="Delete Contract">
                                              <Trash2 className="w-4 h-4" />
                                          </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                 </div>
             ) : (
                 <div className="bg-slate-50 rounded-xl p-12 text-center border-2 border-dashed border-slate-200">
                    <p className="text-gray-400 italic text-sm">No work contracts have been defined yet.</p>
                 </div>
             )}
          </div>
        </div>
        
        <div className="p-6 border-t bg-slate-50 rounded-b-xl flex justify-end">
           <button onClick={onClose} className="px-10 py-2 bg-white border border-gray-200 rounded-lg text-sm font-bold text-slate-700 hover:bg-gray-100 transition-all active:scale-95 shadow-sm">Close Manager</button>
        </div>
      </div>
    </div>
  );
};

export default VendorContractModal;
