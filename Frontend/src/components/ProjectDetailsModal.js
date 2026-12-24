import { useState, useEffect } from "react";
import axios from "axios";
import { X, Target, CheckCircle2, AlertCircle } from "lucide-react";
import HideProjectsDialog from "./HideProjectsDialog";
import { canManageHidden, isShowHiddenOn } from "@/lib/hiddenProjects";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const ProjectDetailsModal = ({ project, onClose, onChanged }) => {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [hideAction, setHideAction] = useState(null);
  const owner = canManageHidden();
  const hiddenNow = !!project.is_hidden && isShowHiddenOn();

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchData = async () => {
    try {
      const response = await axios.get(`${API}/analytics/project/${project.id}`);
      setAnalytics(response.data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (amount) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount || 0);

  const formatDate = (dateStr) => {
    if (!dateStr) return "-";
    const date = new Date(dateStr);
    if (isNaN(date)) return "-";
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b sticky top-0 bg-white z-10">
          <div>
            <h2 className="text-xl font-bold text-slate-900">{project.name}</h2>
            <p className="text-sm text-slate-500 font-medium">{project.client_name}</p>
          </div>
          <div className="flex items-center gap-2">
            {owner && (
              <button
                type="button"
                onClick={() => setHideAction(hiddenNow ? "unhide" : "hide")}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-800"
              >
                {hiddenNow ? "Unhide project" : "Hide project"}
              </button>
            )}
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600 transition-colors">
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-8">
          {loading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900 mx-auto"></div>
              <p className="text-sm text-gray-500 mt-4 font-medium">Analyzing project data...</p>
            </div>
          ) : analytics ? (
            <>
              {/* Financial Summary Cards */}
              <div className={`grid grid-cols-1 sm:grid-cols-2 ${(analytics.total_discount > 0 || analytics.scope_adjustment) ? "md:grid-cols-6" : "md:grid-cols-5"} gap-4`}>
                <div className="bg-slate-50 rounded-xl p-4 border border-slate-100">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Original Contract</p>
                  <p className="text-xl font-black text-slate-900">{formatCurrency(analytics.contract_amount)}</p>
                </div>
                <div className="bg-blue-50 rounded-xl p-4 border border-blue-100">
                  <p className="text-[10px] font-bold text-blue-600 uppercase tracking-wider mb-1">Additional Work</p>
                  <p className="text-xl font-black text-blue-700">{formatCurrency(analytics.total_additional_work)}</p>
                </div>
                {analytics.total_discount > 0 && (
                  <div className="bg-amber-50 rounded-xl p-4 border border-amber-100">
                    <p className="text-[10px] font-bold text-amber-600 uppercase tracking-wider mb-1">Discounts Given</p>
                    <p className="text-xl font-black text-amber-700">{formatCurrency(analytics.total_discount)}</p>
                  </div>
                )}
                {analytics.scope_adjustment ? (
                  <div className="bg-rose-50 rounded-xl p-4 border border-rose-100">
                    <p className="text-[10px] font-bold text-rose-600 uppercase tracking-wider mb-1">Scope Adjustment</p>
                    <p className={`text-xl font-black ${analytics.scope_adjustment < 0 ? "text-rose-700" : "text-green-700"}`}>
                      {analytics.scope_adjustment > 0 ? "+" : "−"}{formatCurrency(Math.abs(analytics.scope_adjustment))}
                    </p>
                  </div>
                ) : null}
                <div className="bg-indigo-50 rounded-xl p-4 border border-indigo-100">
                  <p className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider mb-1">Revised Contract</p>
                  <p className="text-xl font-black text-indigo-700">{formatCurrency(analytics.revised_contract_amount)}</p>
                </div>
                <div className="bg-green-50 rounded-xl p-4 border border-green-100">
                  <p className="text-[10px] font-bold text-green-600 uppercase tracking-wider mb-1">Total Received</p>
                  <p className="text-xl font-black text-green-700">{formatCurrency(analytics.total_received)}</p>
                </div>
                <div className="bg-orange-50 rounded-xl p-4 border border-orange-100">
                  <p className="text-[10px] font-bold text-orange-600 uppercase tracking-wider mb-1">Outstanding</p>
                  <p className="text-xl font-black text-orange-700">{formatCurrency(analytics.outstanding_balance)}</p>
                </div>
              </div>

              {/* Profit Section */}
              <div className="bg-slate-900 rounded-xl p-6 text-white shadow-lg shadow-slate-900/20">
                <div className="flex justify-between items-center">
                   <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Estimated Project Profit</p>
                      <p className={`text-4xl font-black ${analytics.profit >= 0 ? "text-white" : "text-red-400"}`}>
                        {formatCurrency(analytics.profit)}
                      </p>
                   </div>
                   <div className="text-right">
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Profit Margin</p>
                      <p className="text-2xl font-bold text-slate-300">
                        {analytics.revised_contract_amount ? ((analytics.profit / analytics.revised_contract_amount) * 100).toFixed(1) : "0.0"}%
                      </p>
                   </div>
                </div>
              </div>

              {/* Additional Work Breakdown */}
              {analytics.additional_works && analytics.additional_works.length > 0 && (
                <div className="space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 uppercase tracking-widest flex items-center gap-2">
                    <Target className="w-4 h-4 text-blue-500" /> Additional Work Details
                  </h3>
                  <div className="border border-slate-100 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          <th className="p-3">Title</th>
                          <th className="p-3">Date</th>
                          <th className="p-3">Description</th>
                          <th className="p-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {analytics.additional_works.map((work) => (
                          <tr key={work.id} className="border-b border-slate-50 hover:bg-slate-50/50 text-sm">
                            <td className="p-3 font-bold text-slate-800">
                              <span className="flex items-center gap-1.5">
                                {work.amount < 0 ? (
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-red-50 text-red-600 rounded border border-red-100">Deduction</span>
                                ) : (
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-blue-50 text-blue-600 rounded border border-blue-100">Addition</span>
                                )}
                                {work.title}
                              </span>
                            </td>
                            <td className="p-3 text-slate-500">{formatDate(work.date)}</td>
                            <td className="p-3 text-slate-500">{work.description || "-"}</td>
                            <td className={`p-3 text-right font-black ${work.amount < 0 ? "text-red-650 font-bold" : "text-slate-900"}`}>
                              {work.amount < 0 ? "-" : "+"}{formatCurrency(Math.abs(work.amount))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Discount Breakdown */}
              {analytics.discounts && analytics.discounts.length > 0 && (
                <div className="space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 uppercase tracking-widest flex items-center gap-2">
                    <Target className="w-4 h-4 text-amber-500" /> Logged Discount Details
                  </h3>
                  <div className="border border-slate-100 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          <th className="p-3">Discount Title</th>
                          <th className="p-3">Date</th>
                          <th className="p-3">Description</th>
                          <th className="p-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {analytics.discounts.map((disc) => (
                          <tr key={disc.id} className="border-b border-slate-50 hover:bg-slate-50/50 text-sm">
                            <td className="p-3 font-bold text-slate-800">
                              <span className="flex items-center gap-1.5">
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-50 text-amber-700 rounded border border-amber-100">Discount</span>
                                {disc.title}
                              </span>
                            </td>
                            <td className="p-3 text-slate-500">{formatDate(disc.date)}</td>
                            <td className="p-3 text-slate-500">{disc.description || "-"}</td>
                            <td className="p-3 text-right font-black text-amber-700">
                              {formatCurrency(disc.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Scope-wise Breakdown */}
              {analytics.scope_breakdown && analytics.scope_breakdown.length > 0 && (
                <div className="space-y-4">
                   <h3 className="text-sm font-bold text-slate-900 uppercase tracking-widest flex items-center gap-2">
                     <Target className="w-4 h-4 text-slate-400" /> Project Bifurcation (Scope Breakdown)
                   </h3>
                   <div className="grid grid-cols-1 gap-3">
                      {analytics.scope_breakdown.map((scope) => {
                         const progress = Math.min(100, (scope.received_amount / scope.contract_amount) * 100) || 0;
                         return (
                           <div key={scope.id} className="bg-white border border-slate-100 rounded-xl p-4 hover:shadow-md transition-all group">
                              <div className="flex justify-between items-start mb-3">
                                 <div>
                                    <h4 className="font-bold text-slate-900 group-hover:text-blue-600 transition-colors">{scope.name}</h4>
                                    <div className="flex items-center gap-3 mt-1">
                                       <span className="text-xs text-slate-500 font-medium">Contract: <span className="font-bold">{formatCurrency(scope.contract_amount)}</span></span>
                                       <span className="text-xs text-green-600 font-medium">Received: <span className="font-bold">{formatCurrency(scope.received_amount)}</span></span>
                                    </div>
                                 </div>
                                 <div className="text-right">
                                    <p className={`text-sm font-black ${scope.balance > 0 ? 'text-orange-600' : 'text-green-600'}`}>
                                       {scope.balance > 0 ? `Pending: ${formatCurrency(scope.balance)}` : 'Fully Received'}
                                    </p>
                                    {progress >= 100 ? (
                                       <span className="flex items-center gap-1 text-[10px] text-green-600 font-bold justify-end uppercase mt-1">
                                          <CheckCircle2 className="w-3 h-3" /> Milestone Reached
                                       </span>
                                    ) : (
                                       <span className="flex items-center gap-1 text-[10px] text-slate-400 font-bold justify-end uppercase mt-1">
                                          <AlertCircle className="w-3 h-3" /> In Progress
                                       </span>
                                    )}
                                 </div>
                              </div>
                              <div className="w-full bg-slate-100 rounded-full h-2">
                                 <div 
                                    className={`h-2 rounded-full transition-all duration-1000 ${progress >= 100 ? 'bg-green-500' : 'bg-blue-500'}`} 
                                    style={{ width: `${progress}%` }}
                                 ></div>
                              </div>
                           </div>
                         );
                      })}
                   </div>
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-12 text-gray-400 italic">No project data available.</div>
          )}
        </div>
        
        <div className="p-6 bg-slate-50 border-t rounded-b-xl flex justify-end">
           <button onClick={onClose} className="px-10 py-2 bg-white border border-slate-200 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-100 transition-all">Close Details</button>
        </div>
      </div>
      {hideAction && (
        <HideProjectsDialog
          mode={hideAction}
          projectIds={[project.id]}
          onClose={() => setHideAction(null)}
          onDone={() => {
            setHideAction(null);
            onChanged?.();
          }}
        />
      )}
    </div>
  );
};

export default ProjectDetailsModal;
