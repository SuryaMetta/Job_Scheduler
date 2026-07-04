import { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getQueue, patchQueue, listJobs } from '../lib/api';
import { ArrowLeft, PlayCircle, PauseCircle, Settings } from 'lucide-react';

export default function QueueDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { projectRole } = useAuth();
  const projectId = searchParams.get('projectId') || '';
  const [queue, setQueue] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [jobCount, setJobCount] = useState(0);

  const [editConcurrency, setEditConcurrency] = useState('');
  const [editStrategy, setEditStrategy] = useState('FIXED');
  const [editBaseDelay, setEditBaseDelay] = useState('');
  const [editMaxAttempts, setEditMaxAttempts] = useState('');
  const [editMaxDelay, setEditMaxDelay] = useState('');
  const [showRetryForm, setShowRetryForm] = useState(false);

  const isAdmin = projectRole === 'ADMIN';

  useEffect(() => {
    loadQueue();
    fetchJobCount();
  }, [id]);

  useEffect(() => {
    if (queue) {
      setEditConcurrency(String(queue.concurrencyLimit));
      if (queue.retryPolicy) {
        setEditStrategy(queue.retryPolicy.strategy);
        setEditBaseDelay(String(queue.retryPolicy.baseDelayMs));
        setEditMaxAttempts(String(queue.retryPolicy.maxAttempts));
        setEditMaxDelay(String(queue.retryPolicy.maxDelayMs));
      }
    }
  }, [queue]);

  async function loadQueue() {
    if (!id) return;
    try {
      const q = await getQueue(id);
      setQueue(q);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function fetchJobCount() {
    if (!id) return;
    try {
      const allRes = await listJobs({ queueId: id, limit: 1000 });
      setJobCount(allRes.data.length);
    } catch { /* ignore */ }
  }

  async function togglePause() {
    if (!queue || !isAdmin) return;
    setSaving(true);
    try {
      const updated = await patchQueue(queue.id, { isPaused: !queue.isPaused });
      setQueue(updated);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!queue || !isAdmin) return;
    setSaving(true);
    try {
      const payload: any = {};
      if (editConcurrency) payload.concurrencyLimit = parseInt(editConcurrency, 10);
      if (showRetryForm) {
        payload.retryPolicy = {
          strategy: editStrategy,
          baseDelayMs: parseInt(editBaseDelay, 10),
          maxAttempts: parseInt(editMaxAttempts, 10),
          maxDelayMs: parseInt(editMaxDelay, 10),
        };
      }
      const updated = await patchQueue(queue.id, payload);
      setQueue(updated);
      setShowRetryForm(false);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin h-8 w-8 border-2 border-cyan-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!queue) {
    return <div className="text-slate-400">Queue not found</div>;
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <button
        onClick={() => navigate(`/queues?projectId=${projectId}`)}
        className="flex items-center gap-2 text-sm text-slate-400 hover:text-slate-200 transition"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Queues
      </button>

      <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <div className={`p-3 rounded-xl border ${queue.isPaused ? 'bg-amber-500/10 border-amber-500/20' : 'bg-emerald-500/10 border-emerald-500/20'}`}>
              {queue.isPaused ? <PauseCircle className="h-6 w-6 text-amber-400" /> : <PlayCircle className="h-6 w-6 text-emerald-400" />}
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">{queue.name}</h1>
              <p className="text-sm text-slate-400">{queue.isPaused ? 'Paused' : 'Active'} · Concurrency: {queue.concurrencyLimit}</p>
            </div>
          </div>
          {isAdmin && (
            <button
              onClick={togglePause}
              disabled={saving}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition flex items-center gap-2 ${
                queue.isPaused
                  ? 'bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 border border-amber-500/30'
              }`}
            >
              {queue.isPaused ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
              {queue.isPaused ? 'Resume' : 'Pause'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          <div className="bg-slate-800/40 rounded-xl p-3 text-center">
            <p className="text-xs text-slate-400">Jobs</p>
            <p className="text-lg font-bold text-white">{jobCount}</p>
          </div>
          <div className="bg-slate-800/40 rounded-xl p-3 text-center">
            <p className="text-xs text-slate-400">Concurrency</p>
            <p className="text-lg font-bold text-white">{queue.concurrencyLimit}</p>
          </div>
          <div className="bg-slate-800/40 rounded-xl p-3 text-center">
            <p className="text-xs text-slate-400">Priority</p>
            <p className="text-lg font-bold text-white">{queue.priorityDefault}</p>
          </div>
          <div className="bg-slate-800/40 rounded-xl p-3 text-center">
            <p className="text-xs text-slate-400">Shard</p>
            <p className="text-lg font-bold text-white">{queue.shardKey}</p>
          </div>
        </div>

        {isAdmin && (
          <form onSubmit={saveSettings} className="space-y-4 border-t border-slate-800 pt-6">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Settings className="h-4 w-4 text-cyan-400" /> Queue Settings
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Concurrency Limit</label>
                <input
                  type="number"
                  value={editConcurrency}
                  onChange={e => setEditConcurrency(e.target.value)}
                  className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setShowRetryForm(!showRetryForm)}
                  className="bg-slate-800 hover:bg-slate-700 border border-slate-700/60 px-4 py-2 rounded-xl text-sm text-slate-300 transition"
                >
                  {showRetryForm ? 'Hide Retry Policy' : 'Edit Retry Policy'}
                </button>
              </div>
            </div>

            {showRetryForm && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-800/30 rounded-xl p-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Strategy</label>
                  <select
                    value={editStrategy}
                    onChange={e => setEditStrategy(e.target.value)}
                    className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                  >
                    <option value="FIXED">FIXED</option>
                    <option value="LINEAR">LINEAR</option>
                    <option value="EXPONENTIAL">EXPONENTIAL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Base Delay (ms)</label>
                  <input
                    type="number"
                    value={editBaseDelay}
                    onChange={e => setEditBaseDelay(e.target.value)}
                    className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Max Attempts</label>
                  <input
                    type="number"
                    value={editMaxAttempts}
                    onChange={e => setEditMaxAttempts(e.target.value)}
                    className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Max Delay (ms)</label>
                  <input
                    type="number"
                    value={editMaxDelay}
                    onChange={e => setEditMaxDelay(e.target.value)}
                    className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium transition disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
