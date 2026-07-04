import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { listQueues, listProjects, createQueue } from '../lib/api';
import { Layers, Plus, ChevronRight, PauseCircle, PlayCircle } from 'lucide-react';

export default function QueuesPage() {
  const [queues, setQueues] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchParams] = useSearchParams();
  const [selectedProjectId, setSelectedProjectId] = useState(searchParams.get('projectId') || '');
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newConcurrency, setNewConcurrency] = useState('5');
  const { projectRole, setProjectRole, setProjectId } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    loadProjects();
  }, []);

  useEffect(() => {
    loadQueues();
  }, [selectedProjectId]);

  async function loadProjects() {
    try {
      const res = await listProjects();
      setProjects(res.data);
    } catch (err) {
      console.error(err);
    }
  }

  async function loadQueues() {
    setLoading(true);
    try {
      const res = await listQueues(selectedProjectId || undefined);
      setQueues(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await createQueue({
        projectId: selectedProjectId,
        name: newName,
        concurrencyLimit: parseInt(newConcurrency, 10) || 5,
      });
      setShowCreate(false);
      setNewName('');
      await loadQueues();
    } catch (err: any) {
      alert(err.message);
    }
  }

  function openQueue(queue: any) {
    setProjectRole(projectRole);
    setProjectId(selectedProjectId);
    navigate(`/queues/${queue.id}?projectId=${selectedProjectId}`);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin h-8 w-8 border-2 border-cyan-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Queues</h1>
          <p className="text-sm text-slate-400 mt-1">Manage your job queues</p>
        </div>
        {selectedProjectId && (
          <button
            onClick={() => setShowCreate(true)}
            className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 transition"
          >
            <Plus className="h-4 w-4" />
            New Queue
          </button>
        )}
      </div>

      <div className="flex gap-2 flex-wrap">
        <button
          onClick={() => { setSelectedProjectId(''); setProjectRole(null); setProjectId(null); }}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition border ${!selectedProjectId ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-400' : 'bg-slate-800/60 border-slate-700/60 text-slate-400 hover:text-slate-200'}`}
        >
          All
        </button>
        {projects.map(p => (
          <button
            key={p.id}
            onClick={() => { setSelectedProjectId(p.id); }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition border ${selectedProjectId === p.id ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-400' : 'bg-slate-800/60 border-slate-700/60 text-slate-400 hover:text-slate-200'}`}
          >
            {p.name}
          </button>
        ))}
      </div>

      {showCreate && (
        <div className="bg-slate-900/80 border border-slate-700/60 rounded-2xl p-6">
          <h3 className="text-sm font-semibold text-white mb-4">Create Queue</h3>
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Queue Name</label>
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                required
                className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                placeholder="my-queue"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Concurrency Limit</label>
              <input
                type="number"
                value={newConcurrency}
                onChange={e => setNewConcurrency(e.target.value)}
                className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium transition">
                Create
              </button>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-300 px-4 py-2 text-sm transition">
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {queues.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center">
          <Layers className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-300">No queues found</h3>
          <p className="text-sm text-slate-500 mt-1">{selectedProjectId ? 'Create your first queue' : 'Select a project to view queues'}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {queues.map(q => (
            <button
              key={q.id}
              onClick={() => openQueue(q)}
              className="bg-slate-900/40 border border-slate-800 hover:border-cyan-500/40 rounded-2xl p-5 flex items-center justify-between group transition text-left"
            >
              <div className="flex items-center gap-4">
                <div className={`p-3 rounded-xl border ${q.isPaused ? 'bg-amber-500/10 border-amber-500/20' : 'bg-emerald-500/10 border-emerald-500/20'}`}>
                  {q.isPaused ? <PauseCircle className="h-5 w-5 text-amber-400" /> : <PlayCircle className="h-5 w-5 text-emerald-400" />}
                </div>
                <div>
                  <h3 className="font-semibold text-white group-hover:text-cyan-400 transition">{q.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Concurrency: {q.concurrencyLimit} | Priority: {q.priorityDefault}
                    {q.isPaused && <span className="text-amber-400 ml-2">PAUSED</span>}
                  </p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-slate-600 group-hover:text-cyan-400 transition" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
