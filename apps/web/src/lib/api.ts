const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000';

let accessToken: string | null = null;
let refreshToken: string | null = null;
let onLogout: (() => void) | null = null;

export function setTokens(access: string, refresh: string) {
  accessToken = access;
  refreshToken = refresh;
}

export function clearTokens() {
  accessToken = null;
  refreshToken = null;
}

export function getAccessToken() {
  return accessToken;
}

export function setOnLogout(fn: () => void) {
  onLogout = fn;
}

async function tryRefresh(): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    accessToken = data.accessToken;
    refreshToken = data.refreshToken;
    return true;
  } catch {
    return false;
  }
}

export async function api<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  }

  let res = await fetch(url, { ...options, headers });

  if (res.status === 401 && refreshToken) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      headers['Authorization'] = `Bearer ${accessToken}`;
      res = await fetch(url, { ...options, headers });
    } else {
      clearTokens();
      onLogout?.();
      throw new Error('Session expired');
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(err.message || err.error?.message || `API Error ${res.status}`);
  }

  return res.json();
}

// Auth
export async function loginApi(email: string, password: string) {
  const data = await api<{ accessToken: string; refreshToken: string; user: any }>(
    '/auth/login',
    { method: 'POST', body: JSON.stringify({ email, password }) }
  );
  setTokens(data.accessToken, data.refreshToken);
  return data;
}

export async function registerApi(email: string, password: string, name?: string) {
  const data = await api<{ id: string; email: string; name?: string }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  });
  return data;
}

// Organizations
export async function createOrg(name: string) {
  return api<any>('/organizations', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function listOrgs() {
  return api<{ data: any[]; nextCursor: string | null }>('/organizations');
}

// Projects
export async function createProject(name: string, orgId: string) {
  return api<any>('/projects', {
    method: 'POST',
    body: JSON.stringify({ name, orgId }),
  });
}

export async function listProjects() {
  return api<{ data: any[]; nextCursor: string | null }>('/projects');
}

export async function listProjectMembers(projectId: string) {
  return api<{ data: any[]; nextCursor: string | null }>(`/projects/${projectId}/members`);
}

export async function addProjectMember(projectId: string, email: string, role: string) {
  return api<any>(`/projects/${projectId}/members`, {
    method: 'POST',
    body: JSON.stringify({ email, role }),
  });
}

// Queues
export async function createQueue(data: {
  projectId: string;
  name: string;
  priorityDefault?: number;
  concurrencyLimit?: number;
  shardKey?: number;
  retryPolicy?: { strategy: string; baseDelayMs: number; maxAttempts: number; maxDelayMs: number };
}) {
  return api<any>('/queues', { method: 'POST', body: JSON.stringify(data) });
}

export async function listQueues(projectId?: string) {
  const qs = projectId ? `?projectId=${projectId}` : '';
  return api<{ data: any[]; nextCursor: string | null }>(`/queues${qs}`);
}

export async function getQueue(id: string) {
  return api<any>(`/queues/${id}`);
}

export async function patchQueue(id: string, data: {
  isPaused?: boolean;
  concurrencyLimit?: number;
  retryPolicy?: { strategy: string; baseDelayMs: number; maxAttempts: number; maxDelayMs: number };
}) {
  return api<any>(`/queues/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

// Jobs
export async function createJob(queueId: string, data: any) {
  return api<any>(`/queues/${queueId}/jobs`, { method: 'POST', body: JSON.stringify(data) });
}

export async function listJobs(params: {
  status?: string;
  queueId?: string;
  type?: string;
  dateFrom?: string;
  dateTo?: string;
  cursor?: string;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.queueId) qs.set('queueId', params.queueId);
  if (params.type) qs.set('type', params.type);
  if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
  if (params.dateTo) qs.set('dateTo', params.dateTo);
  if (params.cursor) qs.set('cursor', params.cursor);
  if (params.limit) qs.set('limit', String(params.limit));
  return api<{ data: any[]; nextCursor: string | null }>(`/jobs?${qs.toString()}`);
}

export async function getJob(id: string) {
  return api<any>(`/jobs/${id}`);
}

export async function getJobLogs(id: string) {
  return api<any[]>(`/jobs/${id}/logs`);
}

export async function retryJob(id: string) {
  return api<any>(`/jobs/${id}/retry`, { method: 'POST' });
}

export async function cancelJob(id: string) {
  return api<any>(`/jobs/${id}/cancel`, { method: 'POST' });
}

// Workers
export async function listWorkers(cursor?: string) {
  const qs = cursor ? `?cursor=${cursor}` : '';
  return api<{ data: any[]; nextCursor: string | null }>(`/workers${qs}`);
}

// DLQ
export async function listDLQ(cursor?: string) {
  const qs = cursor ? `?cursor=${cursor}` : '';
  return api<{ data: any[]; nextCursor: string | null }>(`/dlq${qs}`);
}

export async function requeueDLQ(id: string) {
  return api<any>(`/dlq/${id}/requeue`, { method: 'POST' });
}

// Metrics
export async function getMetrics(projectId?: string) {
  const qs = projectId ? `?projectId=${projectId}` : '';
  return api<any>(`/metrics${qs}`);
}
