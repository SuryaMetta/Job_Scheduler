import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { getMetrics, listQueues } from '../lib/api';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  AreaChart, Area, Legend,
} from 'recharts';
import { BarChart3, TrendingUp, Activity, Layers } from 'lucide-react';

export default function MetricsPage() {
  const { projectId } = useAuth();
  const [metrics, setMetrics] = useState<any>(null);
  const [queues, setQueues] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState(projectId || '');

  useEffect(() => {
    loadQueues();
  }, []);

  useEffect(() => {
    loadMetrics();
  }, [selectedProjectId]);

  async function loadQueues() {
    try {
      const res = await listQueues();
      setQueues(res.data);
    } catch { /* ignore */ }
  }

  async function loadMetrics() {
    setLoading(true);
    try {
      const data = await getMetrics(selectedProjectId || undefined);
      setMetrics(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  const queueDepthData = metrics?.queueDepths
    ? Object.entries(metrics.queueDepths).map(([queueId, statuses]: [string, any]) => ({
        name: queueId.slice(0, 8),
        ...statuses,
      }))
    : [];

  const allStatuses = [...new Set(queueDepthData.flatMap(d => Object.keys(d).filter(k => k !== 'name')))];

  const COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#f97316'];

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin h-8 w-8 border-2 border-cyan-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Metrics</h1>
          <p className="text-sm text-slate-400 mt-1">System performance and queue insights</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setSelectedProjectId('')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition border ${!selectedProjectId ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-400' : 'bg-slate-800/60 border-slate-700/60 text-slate-400'}`}
          >
            All Projects
          </button>
          {queues.length > 0 && (
            <select
              value={selectedProjectId}
              onChange={e => setSelectedProjectId(e.target.value)}
              className="bg-slate-800/60 border border-slate-700/60 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none"
            >
              {[...new Set(queues.map(q => q.projectId))].map(pid => (
                <option key={pid} value={pid}>Project {pid.slice(0, 8)}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {!metrics ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center">
          <BarChart3 className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-300">No metrics available</h3>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs text-slate-400 uppercase">Success Rate</p>
                <TrendingUp className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-emerald-400">{metrics.successRate?.toFixed(1)}%</p>
            </div>
            <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs text-slate-400 uppercase">Completed</p>
                <Activity className="h-4 w-4 text-cyan-400" />
              </div>
              <p className="text-2xl font-bold text-white">{metrics.completedCount}</p>
            </div>
            <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs text-slate-400 uppercase">Failed</p>
                <Activity className="h-4 w-4 text-red-400" />
              </div>
              <p className="text-2xl font-bold text-red-400">{metrics.failedCount}</p>
            </div>
            <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs text-slate-400 uppercase">Queues Tracked</p>
                <Layers className="h-4 w-4 text-indigo-400" />
              </div>
              <p className="text-2xl font-bold text-white">{Object.keys(metrics.queueDepths || {}).length}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6">
              <h2 className="text-sm font-semibold text-white mb-2">Throughput (Last 24h)</h2>
              <p className="text-xs text-slate-400 mb-6">Completed and failed jobs per hour</p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={metrics.timeSeries || []}>
                    <defs>
                      <linearGradient id="throughputGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.2}/>
                        <stop offset="95%" stopColor="#06b6d4" stopOpacity={0}/>
                      </linearGradient>
                      <linearGradient id="failuresGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.2}/>
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis dataKey="time" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                    <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '8px' }}
                      labelStyle={{ color: '#94a3b8', fontSize: '11px' }}
                      itemStyle={{ fontSize: '12px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', color: '#94a3b8' }} />
                    <Area type="monotone" dataKey="throughput" stroke="#06b6d4" strokeWidth={2} fillOpacity={1} fill="url(#throughputGrad)" name="Completed" />
                    <Area type="monotone" dataKey="failures" stroke="#ef4444" strokeWidth={2} fillOpacity={1} fill="url(#failuresGrad)" name="Failed" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6">
              <h2 className="text-sm font-semibold text-white mb-2">Queue Depth</h2>
              <p className="text-xs text-slate-400 mb-6">Jobs by status per queue</p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={queueDepthData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis dataKey="name" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                    <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '8px' }}
                      labelStyle={{ color: '#94a3b8', fontSize: '11px' }}
                      itemStyle={{ fontSize: '12px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', color: '#94a3b8' }} />
                    {allStatuses.map((s, i) => (
                      <Bar key={s} dataKey={s} stackId="a" fill={COLORS[i % COLORS.length]} name={s} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
