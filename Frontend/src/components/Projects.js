import { useState, useEffect } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Plus, Edit2, Trash2, Eye, DollarSign, TrendingUp, ArrowLeft, Search, Filter, X, BookOpen, RefreshCcw, Briefcase } from "lucide-react";
import ProjectModal from "./ProjectModal";
import ProjectDetailsModal from "./ProjectDetailsModal";
import ProjectLedger from "./ProjectLedger";
import HideProjectsDialog from "./HideProjectsDialog";
import { canManageHidden, isShowHiddenOn } from "@/lib/hiddenProjects";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const Projects = ({ onUpdate, onBack, canGoBack, openTarget, onOpenTargetConsumed }) => {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState(null);
  const [selectedProject, setSelectedProject] = useState(null);
  
  // View State
  const [view, setView] = useState('list'); // 'list' or 'ledger'
  const [ledgerProject, setLedgerProject] = useState(null);

  // Filter States
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const owner = canManageHidden();
  const showHidden = isShowHiddenOn();
  const [selectedIds, setSelectedIds] = useState([]);
  const [hideAction, setHideAction] = useState(null);

  useEffect(() => {
    fetchProjects();
  }, []);

  useEffect(() => {
    if (!openTarget || openTarget.page !== "projects" || loading) return;
    if (openTarget.modal === "project-details" && openTarget.id) {
      const project = projects.find((p) => p.id === openTarget.id);
      if (project) setSelectedProject(project);
      onOpenTargetConsumed?.();
    }
  }, [openTarget, projects, loading]);

  const fetchProjects = async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API}/projects`);
      setProjects(response.data);
    } catch (error) {
      console.error("Error fetching projects:", error);
      toast.error("Failed to load projects");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Are you sure you want to delete this project? This will also delete all related payments and expenses.")) return;

    try {
      await axios.delete(`${API}/projects/${id}`);
      toast.success("Project deleted successfully");
      fetchProjects();
      onUpdate();
    } catch (error) {
      console.error("Error deleting project:", error);
      toast.error("Failed to delete project");
    }
  };

  const handleEdit = (project) => {
    setEditingProject(project);
    setIsModalOpen(true);
  };

  const handleAdd = () => {
    setEditingProject(null);
    setIsModalOpen(true);
  };

  const handleModalClose = () => {
    setIsModalOpen(false);
    setEditingProject(null);
    fetchProjects();
    onUpdate();
  };

  const handleViewDetails = (project) => {
    setSelectedProject(project);
  };

  const handleViewLedger = (project) => {
    setLedgerProject(project);
    setView('ledger');
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(amount || 0);
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "N/A";
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const getStatusColor = (status) => {
    if (!status) return "bg-gray-100 text-gray-800";
    switch (status.toUpperCase()) {
      case "ACTIVE":
        return "bg-green-100 text-green-800";
      case "COMPLETED":
        return "bg-slate-100 text-slate-800";
      case "CANCELLED":
        return "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300";
      case "ON_HOLD":
      case "ON HOLD":
        return "bg-yellow-100 text-yellow-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const getProjectTypeColor = (type) => {
    if (!type) return "bg-indigo-100 text-indigo-800";
    return type.toUpperCase() === "TURNKEY"
      ? "bg-purple-100 text-purple-800"
      : "bg-indigo-100 text-indigo-800";
  };

  const isOverdue = (project) => {
    if (!project.status || project.status.toUpperCase() !== "ACTIVE" || !project.end_date) return false;
    return new Date(project.end_date) < new Date();
  };

  const years = Array.from(
    new Set(
      projects
        .map(p => p.start_date ? new Date(p.start_date).getFullYear() : null)
        .filter(Boolean)
    )
  ).sort((a, b) => b - a);

  const filteredProjects = projects.filter(p => {
    const matchesSearch = !searchTerm ||
      (p.name && p.name.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (p.client_name && p.client_name.toLowerCase().includes(searchTerm.toLowerCase()));
    
    const matchesStatus = statusFilter === "all" ||
      (p.status && p.status.toUpperCase().replace(/\s+/g, '_') === statusFilter.toUpperCase().replace(/\s+/g, '_'));
    
    const matchesType = typeFilter === "all" ||
      (p.project_type && (
        p.project_type.toUpperCase() === typeFilter.toUpperCase() ||
        p.project_type.toUpperCase().includes(typeFilter.toUpperCase()) ||
        typeFilter.toUpperCase().includes(p.project_type.toUpperCase())
      ));
    
    const matchesYear = yearFilter === "all" ||
      (p.start_date && new Date(p.start_date).getFullYear().toString() === yearFilter);

    return matchesSearch && matchesStatus && matchesType && matchesYear;
  });

  const totalFilteredValue = filteredProjects.reduce(
    (sum, p) => sum + (parseFloat(p.contract_amount) || 0),
    0
  );

  const clearFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setTypeFilter("all");
    setYearFilter("all");
  };

  const shownIds = filteredProjects.map((p) => p.id);
  const selectedShown = selectedIds.filter((id) => shownIds.includes(id));
  const allShownSelected = shownIds.length > 0 && shownIds.every((id) => selectedIds.includes(id));

  const toggleSelected = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllShown = () => {
    setSelectedIds((prev) => {
      if (allShownSelected) return prev.filter((id) => !shownIds.includes(id));
      return Array.from(new Set([...prev, ...shownIds]));
    });
  };

  const afterHideAction = () => {
    setHideAction(null);
    setSelectedIds([]);
    fetchProjects();
    onUpdate?.();
  };

  if (view === 'ledger' && ledgerProject) {
    return <ProjectLedger project={ledgerProject} onBack={() => { setView('list'); fetchProjects(); }} onUpdate={fetchProjects} />;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="projects-page">
      <div className="flex justify-between items-center">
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
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">All Projects</h1>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
              {filteredProjects.length === projects.length
                ? `${projects.length} total projects`
                : `${filteredProjects.length} of ${projects.length} total projects`}
              {" • Total Value: "}
              <span className="font-semibold text-slate-900 dark:text-white">{formatCurrency(totalFilteredValue)}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center space-x-2">
          <button
            onClick={fetchProjects}
            disabled={loading}
            className="p-2 text-gray-500 hover:text-slate-900 dark:hover:text-slate-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors disabled:opacity-50"
            title="Refresh List"
          >
            <RefreshCcw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleAdd}
            className="bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-950 transition-colors flex items-center space-x-2"
            data-testid="add-project-btn"
          >
            <Plus className="w-4 h-4" />
            <span>Add Project</span>
          </button>
        </div>
      </div>

      {/* Summary Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-gray-900 p-4 rounded-lg border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Filtered Projects</p>
            <Briefcase className="w-4 h-4 text-slate-500" />
          </div>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {filteredProjects.length}
            {filteredProjects.length !== projects.length && (
              <span className="text-xs font-normal text-gray-500 dark:text-gray-400 ml-2">(of {projects.length})</span>
            )}
          </p>
        </div>

        <div className="bg-white dark:bg-gray-900 p-4 rounded-lg border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Total Contract Value</p>
            <TrendingUp className="w-4 h-4 text-green-600 dark:text-green-400" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {formatCurrency(totalFilteredValue)}
          </p>
        </div>

        <div className="bg-white dark:bg-gray-900 p-4 rounded-lg border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Active Projects</p>
            <div className="w-2.5 h-2.5 rounded-full bg-green-500" />
          </div>
          <p className="text-2xl font-bold text-green-600 dark:text-green-400 mt-1">
            {filteredProjects.filter(p => p.status?.toUpperCase() === 'ACTIVE').length}
          </p>
        </div>

        <div className="bg-white dark:bg-gray-900 p-4 rounded-lg border border-gray-200 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Completed Projects</p>
            <div className="w-2.5 h-2.5 rounded-full bg-slate-400" />
          </div>
          <p className="text-2xl font-bold text-slate-700 dark:text-slate-300 mt-1">
            {filteredProjects.filter(p => p.status?.toUpperCase() === 'COMPLETED').length}
          </p>
        </div>
      </div>

      {/* Filters Section */}
      <div className="bg-white dark:bg-gray-900 rounded-lg shadow-sm border border-gray-200 dark:border-gray-800 p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex-1 min-w-[250px] relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search project or client name..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:ring-2 focus:ring-slate-700 focus:border-transparent text-sm text-gray-900 dark:text-white"
            />
          </div>
          <div className="flex items-center space-x-2">
            <Filter className="w-4 h-4 text-gray-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-slate-700 min-w-[140px]"
            >
              <option value="all">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="COMPLETED">Completed</option>
              <option value="ON_HOLD">On Hold</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-slate-700 min-w-[140px]"
          >
            <option value="all">All Types</option>
            <option value="TURNKEY">Turnkey</option>
            <option value="CONSULTATION">Consultation</option>
          </select>
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-slate-700 min-w-[120px]"
          >
            <option value="all">All Years</option>
            {years.map(year => (
              <option key={year} value={year.toString()}>{year}</option>
            ))}
          </select>
          {(searchTerm || statusFilter !== "all" || typeFilter !== "all" || yearFilter !== "all") && (
            <button
              onClick={clearFilters}
              className="flex items-center space-x-1 text-sm text-red-600 hover:text-red-700 font-medium px-2 py-1 ml-auto"
            >
              <X className="w-4 h-4" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {owner && (
        <div className="flex flex-wrap items-center gap-3 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg px-4 py-3">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" checked={allShownSelected} onChange={toggleSelectAllShown} />
            Select all shown
          </label>
          <span className="text-sm text-gray-600 dark:text-gray-400">{selectedShown.length} selected</span>
          <button
            type="button"
            disabled={selectedShown.length === 0}
            onClick={() => setHideAction("hide")}
            className="px-3 py-1.5 rounded-lg text-sm bg-slate-900 text-white disabled:opacity-40"
          >
            Hide selected ({selectedShown.length})
          </button>
          {showHidden && (
            <button
              type="button"
              disabled={selectedShown.length === 0}
              onClick={() => setHideAction("unhide")}
              className="px-3 py-1.5 rounded-lg text-sm border border-slate-300 dark:border-gray-600 disabled:opacity-40"
            >
              Unhide selected ({selectedShown.length})
            </button>
          )}
        </div>
      )}

      {filteredProjects.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredProjects.map((project) => (
            <div key={project.id} className={`bg-white dark:bg-gray-900 rounded-lg shadow-sm border border-gray-200 dark:border-gray-800 p-6 hover:shadow-md transition-shadow group ${project.is_hidden ? "opacity-60" : ""}`}>
              <div className="flex justify-between items-start mb-3">
                {owner && (
                  <input
                    type="checkbox"
                    className="mt-1 mr-3"
                    checked={selectedIds.includes(project.id)}
                    onChange={() => toggleSelected(project.id)}
                    aria-label={`Select ${project.name}`}
                  />
                )}
                <div className="flex-1">
                  <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">{project.name}</h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">{project.client_name}</p>
                </div>
                <div className="flex flex-col items-end space-y-1">
                  <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusColor(project.status)}`}>
                    {project.status ? (
                      project.status.toUpperCase() === "ACTIVE" 
                        ? "Active" 
                        : project.status.toUpperCase() === "COMPLETED" 
                          ? "Completed" 
                          : project.status.toUpperCase() === "CANCELLED"
                            ? "Cancelled"
                            : "On Hold"
                    ) : ""}
                  </span>
                  {isOverdue(project) && (
                    <span className="px-2 py-1 text-xs font-medium rounded-full bg-red-100 text-red-800 animate-pulse">
                      Overdue
                    </span>
                  )}
                  {owner && project.is_hidden && (
                    <span className="px-2 py-1 text-xs font-medium rounded-full bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                      Hidden
                    </span>
                  )}
                </div>
              </div>

              <div className="mb-4">
                <span className={`inline-block px-2 py-1 text-xs font-medium rounded-full ${getProjectTypeColor(project.project_type)}`}>
                  {project.project_type ? (project.project_type.toUpperCase() === "TURNKEY" ? "Turnkey Project" : "Consultation Project") : ""}
                </span>
              </div>

              <div className="space-y-2 mb-4">
                {project.contract_amount && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-400">Contract Amount:</span>
                    <span className="font-semibold text-gray-900 dark:text-white">{formatCurrency(project.contract_amount)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">Start Date:</span>
                  <span className="text-gray-900 dark:text-white">{formatDate(project.start_date)}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-4 border-t border-gray-200 dark:border-gray-800">
                <button
                  onClick={() => handleViewLedger(project)}
                  className="flex-1 flex items-center justify-center gap-2 bg-slate-50 dark:bg-slate-900/20 text-slate-900 dark:text-slate-500 py-2 rounded-lg text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-900/30 transition-colors"
                >
                  <BookOpen className="w-4 h-4" />
                  View Ledger
                </button>
                <div className="flex gap-1">
                  <button
                    onClick={() => handleViewDetails(project)}
                    className="p-2 text-gray-500 hover:text-slate-900 dark:hover:text-slate-500 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    title="Quick Details"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleEdit(project)}
                    className="p-2 text-gray-500 hover:text-green-600 dark:hover:text-green-400 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    title="Edit Project"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(project.id)}
                    className="p-2 text-gray-500 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    title="Delete Project"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-900 rounded-lg shadow-sm border border-gray-200 dark:border-gray-800 p-12 text-center">
          <p className="text-gray-500 dark:text-gray-400 mb-4">
            {projects.length === 0 ? "No projects yet" : "No projects match your filters"}
          </p>
          {projects.length === 0 ? (
            <button
              onClick={handleAdd}
              className="text-slate-900 hover:text-slate-950 font-medium"
            >
              Create your first project
            </button>
          ) : (
            <button
              onClick={clearFilters}
              className="text-slate-900 hover:text-slate-950 font-medium"
            >
              Clear all filters
            </button>
          )}
        </div>
      )}

      {isModalOpen && (
        <ProjectModal
          project={editingProject}
          onClose={handleModalClose}
        />
      )}

      {selectedProject && (
        <ProjectDetailsModal
          project={selectedProject}
          onClose={() => {
            setSelectedProject(null);
            onUpdate();
          }}
          onChanged={() => {
            setSelectedProject(null);
            fetchProjects();
            onUpdate?.();
          }}
        />
      )}

      {hideAction && (
        <HideProjectsDialog
          mode={hideAction}
          projectIds={selectedShown}
          onClose={() => setHideAction(null)}
          onDone={afterHideAction}
        />
      )}
    </div>
  );
};

export default Projects;