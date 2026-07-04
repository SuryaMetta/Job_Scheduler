import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { listJobs, getJob, getJobLogs, retryJob, cancelJob, listQueues } from '../lib/api';
import { getSocket } from '../lib/socket';
import { Briefcase, Search, X, RotateCcw, Ban, Clock, CheckCircle, AlertTriangle, Skull, Loader2 } from 'lucide-react';

const STATUS_ICONS: Record<string, any> = {
  QUEUED: Clock,
  SCHEDULED: Clock,
  CLAIMED: Loader2,
  RUNNING: Loader2,
  COMPLETED: CheckCircle,
  FAILED: AlertTriangle,
  DEAD_LETTER: Skull,
  CANCELLED: Ban,
};

const STATUS_COLORS: Record<string, string> = {
  QUEUED: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
  SCHEDULED: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
  CLAIMED: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
  RUNNING: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
  COMPLETED: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  FAILED: 'text-red-400 bg-red-500/10 border-red-500/20',
  DEAD_LETTER: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
  CANCELLED: 'text-slate-400 bg-slate-500/10 border-slate-500/20',
};

export default function JobsPage() {
  const { projectId } = useAuth();

  const [jobs, setJobs] = useState<any[]>([]);
  const [queues, setQueues] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [statusFilter, setStatusFilter] = useState('');
  const [queueFilter, setQueueFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selectedJob, setSelectedJob] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [jobDetail, setJobDetail] = useState<any>(null);
  const [jobLogs, setJobLogs] = useState<any[]>([]);
  const [retrying, setRetrying] = useState(false);

  const loadJobs = useCallback(async (cursor?: string) => {
    try {
      const res = await listJobs({
        status: statusFilter || undefined,
        queueId: queueFilter || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        cursor,
        limit: 20,
      });
      if (cursor) {
        setJobs(prev => [...prev, ...res.data]);
      } else {
        setJobs(res.data);
      }
      setNextCursor(res.nextCursor);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [statusFilter, queueFilter, dateFrom, dateTo]);

  useEffect(() => {
    setLoading(true);
    setJobs([]);
    loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    listQueues().then(res => setQueues(res.data)).catch(() => {});
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket.connected) socket.connect();
    if (projectId) socket.emit('join-project', projectId);

    socket.on('job:status', (data: any) => {
      setJobs(prev => prev.map(j => j.id === data.jobId ? { ...j, status: data.status } : j));
    });

    return () => {
      if (projectId) socket.emit('leave-project', projectId);
      socket.off('job:status');
    };
  }, [projectId]);

  function applyFilters() {
    setLoading(true);
    setJobs([]);
    loadJobs();
  }

  function loadMore() {
    if (nextCursor && !loadingMore) {
      setLoadingMore(true);
      loadJobs(nextCursor);
    }
  }

  async function openDetail(job: any) {
    setSelectedJob(job);
    setDetailLoading(true);
    setJobDetail(null);
    setJobLogs([]);
    try {
      const [detail, logs] = await Promise.all([
        getJob(job.id),
        getJobLogs(job.id),
      ]);
      setJobDetail(detail);
      setJobLogs(logs);
    } catch (err) {
      console.error(err);
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleRetry() {
    if (!selectedJob) return;
    setRetrying(true);
    try {
      await retryJob(selectedJob.id);
      setSelectedJob(null);
      loadJobs();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setRetrying(false);
    }
  }

  async function handleCancel(jobId: string) {
    try {
      await cancelJob(jobId);
      loadJobs();
    } catch (err: any) {
      alert(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Jobs</h1>
        <p className="text-sm text-slate-400 mt-1">Browse, filter, and manage jobs</p>
      </div>

      <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Status</label>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            >
              <option value="">All Statuses</option>
              <option value="QUEUED">Queued</option>
              <option value="RUNNING">Running</option>
              <option value="COMPLETED">Completed</option>
              <option value="FAILED">Failed</option>
              <option value="DEAD_LETTER">Dead Letter</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Queue</label>
            <select
              value={queueFilter}
              onChange={e => setQueueFilter(e.target.value)}
              className="bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            >
              <option value="">All Queues</option>
              {queues.map(q => <option key={q.id} value={q.id}>{q.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">From</label>
            <input
              type="date"
              value={dateFrom}
              onChange={e => setDateFrom(e.target.value)}
              className="bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">To</label>
            <input
              type="date"
              value={dateTo}
              onChange={e => setDateTo(e.target.value)}
              className="bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
          </div>
          <button
            onClick={applyFilters}
            className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 transition"
          >
            <Search className="h-4 w-4" /> Search
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin h-8 w-8 border-2 border-cyan-500 border-t-transparent rounded-full" />
        </div>
      ) : jobs.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center">
          <Briefcase className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-300">No jobs found</h3>
        </div>
      ) : (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                  <th className="text-left px-4 py-3 font-medium">Type</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Queue</th>
                  <th className="text-left px-4 py-3 font-medium">Attempts</th>
                  <th className="text-left px-4 py-3 font-medium">Created</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map(job => {
                  const StatusIcon = STATUS_ICONS[job.status] || Clock;
                  return (
                    <tr
                      key={job.id}
                      className="border-b border-slate-800/60 hover:bg-slate-800/30 cursor-pointer transition"
                      onClick={() => openDetail(job)}
                    >
                      <td className="px-4 py-3 text-white font-medium">{job.type}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium border ${STATUS_COLORS[job.status] || ''}`}>
                          <StatusIcon className="h-3 w-3" />
                          {job.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{job.queue?.name || job.queueId?.slice(0, 8)}</td>
                      <td className="px-4 py-3 text-slate-400">{job.attempts}/{job.maxAttempts}</td>
                      <td className="px-4 py-3 text-slate-400 text-xs">{new Date(job.createdAt).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">
                        {job.status === 'QUEUED' && (
                          <button
                            onClick={e => { e.stopPropagation(); handleCancel(job.id); }}
                            className="text-slate-500 hover:text-red-400 transition p-1"
                            title="Cancel"
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        )}
                        {['FAILED', 'DEAD_LETTER'].includes(job.status) && (
                          <button
                            onClick={e => { e.stopPropagation(); openDetail(job); }}
                            className="text-slate-500 hover:text-cyan-400 transition p-1"
                            title="Retry"
                          >
                            <RotateCcw className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {nextCursor && (
            <div className="p-4 text-center">
              <button
                onClick={loadMore}
                disabled={loadingMore}
                className="text-sm text-cyan-400 hover:text-cyan-300 transition disabled:opacity-50"
              >
                {loadingMore ? 'Loading...' : 'Load More'}
              </button>
            </div>
          )}
        </div>
      )}

      {selectedJob && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/60" onClick={() => setSelectedJob(null)} />
          <div className="relative w-full max-w-lg bg-slate-900 border-l border-slate-800 overflow-y-auto">
            <div className="sticky top-0 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 p-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Job Detail</h2>
              <button onClick={() => setSelectedJob(null)} className="text-slate-400 hover:text-slate-200 transition">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 space-y-6">
              {detailLoading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin h-6 w-6 border-2 border-cyan-500 border-t-transparent rounded-full" />
                </div>
              ) : jobDetail ? (
                <>
                  <div>
                    <h3 className="text-xs text-slate-400 uppercase mb-2">Job Info</h3>
                    <div className="bg-slate-800/40 rounded-xl p-4 space-y-2 text-sm">
                      <div className="flex justify-between"><span className="text-slate-400">ID</span><span className="text-white font-mono text-xs">{jobDetail.id}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Type</span><span className="text-white">{jobDetail.type}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Status</span>
                        <span className={`px-2 py-0.5 rounded-lg text-xs font-medium border ${STATUS_COLORS[jobDetail.status] || ''}`}>{jobDetail.status}</span>
                      </div>
                      <div className="flex justify-between"><span className="text-slate-400">Attempts</span><span className="text-white">{jobDetail.attempts}/{jobDetail.maxAttempts}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Priority</span><span className="text-white">{jobDetail.priority}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Created</span><span className="text-white text-xs">{new Date(jobDetail.createdAt).toLocaleString()}</span></div>
                      {jobDetail.startedAt && <div className="flex justify-between"><span className="text-slate-400">Started</span><span className="text-white text-xs">{new Date(jobDetail.startedAt).toLocaleString()}</span></div>}
                      {jobDetail.completedAt && <div className="flex justify-between"><span className="text-slate-400">Completed</span><span className="text-white text-xs">{new Date(jobDetail.completedAt).toLocaleString()}</span></div>}
                    </div>
                  </div>

                  {jobDetail.executions && jobDetail.executions.length > 0 && (
                    <div>
                      <h3 className="text-xs text-slate-400 uppercase mb-2">Execution Timeline</h3>
                      <div className="space-y-2">
                        {jobDetail.executions.map((ex: any) => (
                          <div key={ex.id} className="bg-slate-800/40 rounded-xl p-3 text-sm">
                            <div className="flex justify-between text-xs mb-1">
                              <span className={ex.status === 'COMPLETED' ? 'text-emerald-400' : 'text-red-400'}>{ex.status}</span>
                              <span className="text-slate-500">{ex.durationMs ? `${ex.durationMs}ms` : '-'}</span>
                            </div>
                            <p className="text-xs text-slate-500">Worker: {ex.workerId?.slice(0, 8)}</p>
                            {ex.error && <p className="text-xs text-red-400 mt-1">{ex.error}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {jobLogs.length > 0 && (
                    <div>
                      <h3 className="text-xs text-slate-400 uppercase mb-2">Logs</h3>
                      <div className="bg-slate-950 rounded-xl p-3 space-y-1 max-h-48 overflow-y-auto font-mono text-xs">
                        {jobLogs.map(log => (
                          <div key={log.id} className={`${log.level === 'ERROR' ? 'text-red-400' : log.level === 'WARN' ? 'text-amber-400' : 'text-slate-400'}`}>
                            <span className="text-slate-600">[{new Date(log.createdAt).toLocaleTimeString()}]</span> {log.message}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2">
                    {['FAILED', 'DEAD_LETTER'].includes(jobDetail.status) && (
                      <button
                        onClick={handleRetry}
                        disabled={retrying}
                        className="flex-1 bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium transition disabled:opacity-50 flex items-center justify-center gap-2"
                      >
                        <RotateCcw className="h-4 w-4" /> {retrying ? 'Retrying...' : 'Retry'}
                      </button>
                    )}
                    {jobDetail.status === 'QUEUED' && (
                      <button
                        onClick={() => handleCancel(jobDetail.id)}
                        className="flex-1 bg-red-500/20 hover:bg-red-500/30 text-red-400 px-4 py-2 rounded-xl text-sm font-medium transition border border-red-500/30"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-slate-400 text-sm text-center py-8">Failed to load job details</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
