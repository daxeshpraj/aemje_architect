import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import {
  Search,
  Briefcase,
  Users,
  MessageSquare,
  Building2,
  CreditCard,
  Wallet,
  UserCog,
  HandCoins,
  Loader2,
  ArrowRight,
} from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const GROUP_ICONS = {
  projects: Briefcase,
  clients: Users,
  inquiries: MessageSquare,
  agencies: Building2,
  transactions: CreditCard,
  expenses: Wallet,
  staff: UserCog,
  loans: HandCoins,
};

const GlobalSearch = ({ onOpenSearchResult, autoFocusToken }) => {
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const inputRef = useRef(null);
  const debounceRef = useRef(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select?.();
    }
  }, [autoFocusToken]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setGroups([]);
      setSearched(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await axios.get(`${API}/search`, {
          params: { q: trimmed, limit: 20 },
        });
        setGroups(res.data?.groups || []);
        setSearched(true);
      } catch (err) {
        toast.error(err.response?.data?.detail || "Search failed");
        setGroups([]);
        setSearched(true);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const handleSelect = (result) => {
    if (!result?.page) return;
    onOpenSearchResult?.(result);
  };

  const totalHits = groups.reduce((sum, g) => sum + (g.results?.length || 0), 0);

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Search className="w-7 h-7 text-slate-700 dark:text-slate-300" />
          Global Search
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Search projects, clients, agencies, payments, expenses, staff, and loans. Press Ctrl+K anytime.
        </p>
      </div>

      <div className="relative mb-6">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, phone, receipt, invoice, amount, notes…"
          className="w-full pl-12 pr-4 py-4 text-base rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-slate-900 dark:text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-900/20 dark:focus:ring-slate-400/30"
          data-testid="global-search-input"
        />
        {loading && (
          <Loader2 className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 animate-spin" />
        )}
      </div>

      {query.trim().length > 0 && query.trim().length < 2 && (
        <p className="text-sm text-slate-500 dark:text-slate-400">Type at least 2 characters to search.</p>
      )}

      {searched && !loading && totalHits === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-200 dark:border-gray-700 p-10 text-center">
          <p className="text-slate-600 dark:text-slate-300 font-medium">No results for “{query.trim()}”</p>
          <p className="text-sm text-slate-400 mt-1">Try a name, phone, receipt number, or amount.</p>
        </div>
      )}

      <div className="space-y-6">
        {groups.map((group) => {
          const Icon = GROUP_ICONS[group.key] || Search;
          return (
            <section key={group.key}>
              <div className="flex items-center gap-2 mb-2 px-1">
                <Icon className="w-4 h-4 text-slate-500" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {group.label}
                </h2>
                <span className="text-xs text-slate-400">({group.results?.length || 0})</span>
              </div>
              <div className="bg-white dark:bg-gray-900 rounded-2xl border border-slate-200 dark:border-gray-800 divide-y divide-slate-100 dark:divide-gray-800 overflow-hidden">
                {(group.results || []).map((result) => (
                  <button
                    key={`${result.type}-${result.id}`}
                    type="button"
                    onClick={() => handleSelect(result)}
                    className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-gray-800/70 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-slate-900 dark:text-white truncate">{result.title}</div>
                      {result.subtitle ? (
                        <div className="text-sm text-slate-500 dark:text-slate-400 truncate">{result.subtitle}</div>
                      ) : null}
                      {result.meta ? (
                        <div className="text-xs text-slate-400 mt-0.5 truncate">{result.meta}</div>
                      ) : null}
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-300 flex-shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};

export default GlobalSearch;
