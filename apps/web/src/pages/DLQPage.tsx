import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { listDLQ, requeueDLQ } from '../lib/api';
import { AlertOctagon, RotateCcw, Skull } from 'lucide-react';

export default function DLQPage() {
  const { projectRole } = useAuth();
  const isAdmin = projectRole === 'ADMIN';
  const [entries, setEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [requeueing, setRequeueing] = useState<string | null>(null);

  useEffect(() => {
    loadDLQ();
  }, []);

  async function loadDLQ() {
    try {
      const res = await listDLQ();
      setEntries(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleRequeue(id: string) {
    setRequeueing(id);
    try {
      await requeueDLQ(id);
      setEntries(prev => prev.filter(e => e.id !== id));
    } catch (err: any) {
      alert(err.message);
    } finally {
      setRequeueing(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin h-8 w-8 border-2 border-cyan-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Dead Letter Queue</h1>
        <p className="text-sm text-slate-400 mt-1">Jobs that failed after exhausting all retry attempts</p>
      </div>

      {entries.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center">
          <AlertOctagon className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-300">No dead letter entries</h3>
          <p className="text-sm text-slate-500 mt-1">All jobs are processing successfully</p>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map(entry => (
            <div key={entry.id} className="bg-slate-900/40 border border-slate-800 rounded-2xl p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="bg-rose-500/10 p-2.5 rounded-xl border border-rose-500/20 shrink-0 mt-0.5">
                    <Skull className="h-5 w-5 text-rose-400" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold text-white text-sm">{entry.job?.type || 'Unknown'}</h3>
                      <span className="text-xs text-slate-500 font-mono">{entry.jobId?.slice(0, 8)}</span>
                    </div>
                    <p className="text-sm text-slate-400 mt-1 break-words">{entry.reason}</p>
                    <p className="text-xs text-slate-500 mt-2">
                      Moved to DLQ: {new Date(entry.movedAt).toLocaleString()}
                    </p>
                    {entry.job?.queue && (
                      <p className="text-xs text-slate-500 mt-0.5">
                        Queue: {entry.job.queue.name}
                      </p>
                    )}
                  </div>
                </div>
                {isAdmin && (
                  <button
                    onClick={() => handleRequeue(entry.id)}
                    disabled={requeueing === entry.id}
                    className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-3 py-2 rounded-xl text-xs font-medium transition disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                  >
                    <RotateCcw className={`h-3.5 w-3.5 ${requeueing === entry.id ? 'animate-spin' : ''}`} />
                    {requeueing === entry.id ? '...' : 'Requeue'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
