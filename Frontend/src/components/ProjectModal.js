import { useState, useEffect, useMemo } from "react";
import axios from "axios";
import { toast } from "sonner";
import { X, Plus, Trash2 } from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const DEFAULT_SCOPES = ["Civil Project", "Interior Project", "Structure Project", "Electrical Project", "Plumbing Project"];

function parseScopeAmount(raw) {
  const text = String(raw ?? "").trim().replace(/,/g, "");
  if (!text || text === "+" || text === "-") {
    return { contract_amount: 0, amount_mode: "text", impact: 0 };
  }
  if (text.startsWith("+")) {
    const amount = Math.abs(parseFloat(text.slice(1)) || 0);
    return { contract_amount: amount, amount_mode: "add", impact: amount };
  }
  if (text.startsWith("-")) {
    const amount = Math.abs(parseFloat(text.slice(1)) || 0);
    return { contract_amount: amount, amount_mode: "deduct", impact: -amount };
  }
  const amount = Math.abs(parseFloat(text) || 0);
  return { contract_amount: amount, amount_mode: "text", impact: 0 };
}

function scopeAmountToInput(scope) {
  const amount = Math.abs(parseFloat(scope.contract_amount) || 0);
  const mode = scope.amount_mode || "text";
  if (!amount) return "";
  if (mode === "add") return `+${amount}`;
  if (mode === "deduct") return `-${amount}`;
  return String(amount);
}

const ProjectModal = ({ project, onClose }) => {
  const [formData, setFormData] = useState({
    name: "",
    client_name: "",
    project_type: "TURNKEY",
    contract_amount: "",
    status: "ACTIVE",
    start_date: new Date().toISOString().split("T")[0],
    end_date: "",
    description: "",
  });
  
  const [scopes, setScopes] = useState([]);

  useEffect(() => {
    if (project) {
      setFormData({
        name: project.name,
        client_name: project.client_name,
        project_type: project.project_type,
        contract_amount: (project.original_contract_amount !== undefined ? project.original_contract_amount : project.contract_amount) || "",
        status: project.status,
        start_date: new Date(project.start_date).toISOString().split("T")[0],
        end_date: project.end_date ? new Date(project.end_date).toISOString().split("T")[0] : "",
        description: project.description || "",
      });
      
      if (project.scopes && project.scopes.length > 0) {
        setScopes(project.scopes.map(s => ({
          name: s.name,
          amount: scopeAmountToInput(s),
          enabled: true
        })));
      } else {
        setScopes(DEFAULT_SCOPES.map(name => ({ name, amount: "", enabled: false })));
      }
    } else {
      setScopes(DEFAULT_SCOPES.map(name => ({ name, amount: "", enabled: false })));
    }
  }, [project]);

  const scopeImpact = useMemo(() => {
    return scopes
      .filter(s => s.enabled)
      .reduce((sum, s) => sum + parseScopeAmount(s.amount).impact, 0);
  }, [scopes]);

  const originalContract = parseFloat(formData.contract_amount) || 0;
  const netAfterScopes = originalContract + scopeImpact;

  const formatCurrency = (amount) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount || 0);

  const handleStatusChange = (newStatus) => {
    let newEndDate = formData.end_date;
    if ((newStatus === "COMPLETED" || newStatus === "CANCELLED" || newStatus === "Completed") && !formData.end_date) {
      newEndDate = new Date().toISOString().split("T")[0];
    }
    setFormData({ ...formData, status: newStatus, end_date: newEndDate });
  };

  const toggleScope = (index) => {
    const newScopes = [...scopes];
    newScopes[index].enabled = !newScopes[index].enabled;
    setScopes(newScopes);
  };

  const updateScopeAmount = (index, amount) => {
    const newScopes = [...scopes];
    newScopes[index].amount = amount;
    setScopes(newScopes);
  };

  const addCustomScope = () => {
    const name = window.prompt("Enter scope name:");
    if (name) {
      setScopes([...scopes, { name, amount: "", enabled: true }]);
    }
  };

  const removeScope = (index) => {
      setScopes(scopes.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (formData.end_date && new Date(formData.end_date) < new Date(formData.start_date)) {
        toast.error("End date cannot be before start date");
        return;
      }

      const activeScopes = scopes.filter(s => s.enabled).map(s => {
          const parsed = parseScopeAmount(s.amount);
          return {
            name: s.name,
            contract_amount: parsed.contract_amount,
            amount_mode: parsed.amount_mode
          };
      });

      const payload = {
        ...formData,
        contract_amount: formData.contract_amount ? parseFloat(formData.contract_amount) : null,
        start_date: new Date(formData.start_date).toISOString(),
        end_date: formData.end_date ? new Date(formData.end_date).toISOString() : null,
        scopes: activeScopes
      };
      
      if (project) {
        await axios.put(`${API}/projects/${project.id}`, payload);
        toast.success("Project updated");
      } else {
        await axios.post(`${API}/projects`, payload);
        toast.success("Project created");
      }
      onClose();
    } catch (error) {
      toast.error("Failed to save project");
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[95vh] overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b sticky top-0 bg-white z-10">
          <h2 className="text-xl font-bold">{project ? "Edit Project" : "Add Project"}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          <div className="space-y-4">
             <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Basic Information</h3>
             <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Project Name *</label>
                  <input type="text" required value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Client Name *</label>
                  <input type="text" required value={formData.client_name} onChange={(e) => setFormData({ ...formData, client_name: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" />
                </div>
             </div>

             <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Project Type *</label>
                  <select value={formData.project_type} onChange={(e) => setFormData({ ...formData, project_type: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm">
                    <option value="TURNKEY">Turnkey Project</option>
                    <option value="CONSULTATION">Consultation-based Project</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Status *</label>
                  <select value={formData.status} onChange={(e) => handleStatusChange(e.target.value)} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm">
                    <option value="ACTIVE">Active</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="ON_HOLD">On Hold</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Total Contract (₹)</label>
                  <input type="number" step="0.01" min="0" value={formData.contract_amount} onChange={(e) => setFormData({ ...formData, contract_amount: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-bold text-slate-900" />
                  {scopeImpact !== 0 && (
                    <p className="text-[11px] mt-1.5 text-slate-600">
                      After scopes: <span className={`font-bold ${netAfterScopes < 0 ? "text-red-600" : "text-slate-900"}`}>{formatCurrency(netAfterScopes)}</span>
                      <span className="text-gray-400"> ({scopeImpact > 0 ? "+" : "−"}{formatCurrency(Math.abs(scopeImpact))})</span>
                    </p>
                  )}
                </div>
             </div>
          </div>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
               <div>
                 <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Project Bifurcation (Scopes)</h3>
                 <p className="text-[11px] text-gray-400 mt-0.5">A plain number is a note only. Start with + to add, or - to deduct, from Total Contract.</p>
               </div>
               <button type="button" onClick={addCustomScope} className="text-xs flex items-center gap-1 text-slate-900 hover:underline font-bold">
                 <Plus className="w-3 h-3" /> Add Custom Scope
               </button>
            </div>
            <div className="grid grid-cols-1 gap-3 bg-gray-50 p-4 rounded-xl border border-gray-100">
              {scopes.map((scope, index) => (
                <div key={index} className="flex items-center gap-4 bg-white p-3 rounded-lg border border-gray-200 shadow-sm transition-all hover:border-slate-300">
                  <input 
                    type="checkbox" 
                    checked={scope.enabled} 
                    onChange={() => toggleScope(index)}
                    className="w-4 h-4 rounded text-slate-900 focus:ring-slate-900" 
                  />
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-semibold truncate ${scope.enabled ? 'text-gray-900' : 'text-gray-400'}`}>{scope.name}</p>
                  </div>
                  {scope.enabled && (
                    <div className="flex items-center gap-2">
                       <span className="text-gray-400 text-xs">₹</span>
                       <input 
                         type="text"
                         inputMode="decimal"
                         placeholder="123, +123, or -123" 
                         value={scope.amount} 
                         onChange={(e) => updateScopeAmount(index, e.target.value)}
                         className="w-36 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:border-slate-900"
                       />
                       <button type="button" onClick={() => removeScope(index)} className="p-1 text-red-400 hover:text-red-600 transition-colors">
                         <Trash2 className="w-4 h-4" />
                       </button>
                    </div>
                  )}
                </div>
              ))}
              {scopes.length === 0 && <p className="text-xs text-center text-gray-400 italic">No scopes defined.</p>}
              {scopeImpact !== 0 && (
                <div className="flex justify-between items-center pt-2 border-t border-gray-200 text-xs font-semibold">
                  <span className="text-gray-500 uppercase tracking-wider">Contract impact</span>
                  <span className={scopeImpact < 0 ? "text-red-600" : "text-green-700"}>
                    {scopeImpact > 0 ? "+" : "−"} {formatCurrency(Math.abs(scopeImpact))}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
             <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Dates & Details</h3>
             <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Start Date *</label>
                  <input type="date" required value={formData.start_date} onChange={(e) => setFormData({ ...formData, start_date: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">End Date</label>
                  <input type="date" value={formData.end_date} onChange={(e) => setFormData({ ...formData, end_date: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" />
                </div>
             </div>
             <div>
               <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description</label>
               <textarea rows="2" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm" />
             </div>
          </div>

          <div className="flex justify-end space-x-3 pt-4 border-t border-gray-100">
            <button type="button" onClick={onClose} className="px-6 py-2 border border-gray-200 rounded-lg text-sm font-bold text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
            <button type="submit" className="px-8 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-950 shadow-lg shadow-slate-900/20 text-sm font-bold transition-all transform active:scale-95">
              {project ? "Save Changes" : "Create Project"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ProjectModal;
