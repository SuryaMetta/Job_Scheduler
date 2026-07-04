import { useState, useEffect } from 'react';
import { listWorkers } from '../lib/api';
import { getSocket } from '../lib/socket';
import { Server, Cpu, Activity } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  DRAINING: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
  DEAD: 'text-red-400 bg-red-500/10 border-red-500/20',
};

export default function WorkersPage() {
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadWorkers();
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket.connected) socket.connect();

    socket.on('worker:heartbeat', (data: any) => {
      setWorkers(prev => prev.map(w =>
        w.id === data.workerId
          ? { ...w, heartbeats: [{ lastSeen: data.lastSeen, currentJobCount: data.currentJobCount }] }
          : w
      ));
    });

    return () => {
      socket.off('worker:heartbeat');
    };
  }, []);

  async function loadWorkers() {
    try {
      const res = await listWorkers();
      setWorkers(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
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
        <h1 className="text-2xl font-bold text-white">Workers</h1>
        <p className="text-sm text-slate-400 mt-1">Monitor worker nodes processing jobs</p>
      </div>

      {workers.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center">
          <Server className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-300">No workers registered</h3>
          <p className="text-sm text-slate-500 mt-1">Workers will appear here once they start and register</p>
        </div>
      ) : (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                  <th className="text-left px-4 py-3 font-medium">Worker</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Host</th>
                  <th className="text-left px-4 py-3 font-medium">PID</th>
                  <th className="text-left px-4 py-3 font-medium">Current Load</th>
                  <th className="text-left px-4 py-3 font-medium">Last Heartbeat</th>
                  <th className="text-left px-4 py-3 font-medium">Started</th>
                </tr>
              </thead>
              <tbody>
                {workers.map(w => {
                  const lastHb = w.heartbeats?.[0];
                  const isStale = lastHb && (Date.now() - new Date(lastHb.lastSeen).getTime()) > 15000;
                  return (
                    <tr key={w.id} className="border-b border-slate-800/60 hover:bg-slate-800/30 transition">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Cpu className="h-4 w-4 text-cyan-400" />
                          <span className="text-white font-mono text-xs">{w.id?.slice(0, 8)}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium border ${STATUS_COLORS[w.status] || 'text-slate-400'}`}>
                          {w.status === 'ACTIVE' && <span className="relative flex h-2 w-2">
                            <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isStale ? 'bg-amber-400' : 'bg-emerald-400'}`} />
                            <span className={`relative inline-flex rounded-full h-2 w-2 ${isStale ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                          </span>}
                          {w.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{w.hostname}</td>
                      <td className="px-4 py-3 text-slate-400">{w.pid}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Activity className="h-3 w-3 text-slate-500" />
                          <span className="text-white">{lastHb?.currentJobCount || 0}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {lastHb ? (
                          <span className={`text-xs ${isStale ? 'text-amber-400' : 'text-slate-400'}`}>
                            {new Date(lastHb.lastSeen).toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">Never</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">{new Date(w.startedAt).toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
