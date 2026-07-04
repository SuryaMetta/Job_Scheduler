import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { listProjects, createProject, createOrg } from '../lib/api';
import { FolderKanban, Plus, ChevronRight } from 'lucide-react';

export default function ProjectsPage() {
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [creating, setCreating] = useState(false);
  const { setProjectRole, setProjectId } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    loadProjects();
  }, []);

  async function loadProjects() {
    try {
      const res = await listProjects();
      setProjects(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const org = await createOrg(orgName);
      await createProject(newName, org.id);
      setShowCreate(false);
      setNewName('');
      setOrgName('');
      await loadProjects();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setCreating(false);
    }
  }

  function openProject(proj: any) {
    setProjectRole(null);
    setProjectId(proj.id);
    navigate(`/queues?projectId=${proj.id}`);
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
          <h1 className="text-2xl font-bold text-white">Projects</h1>
          <p className="text-sm text-slate-400 mt-1">Select a project to manage its queues and jobs</p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 transition"
        >
          <Plus className="h-4 w-4" />
          New Project
        </button>
      </div>

      {showCreate && (
        <div className="bg-slate-900/80 border border-slate-700/60 rounded-2xl p-6">
          <h3 className="text-sm font-semibold text-white mb-4">Create Project</h3>
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Project Name</label>
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                required
                className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                placeholder="My Project"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Organization Name</label>
              <input
                value={orgName}
                onChange={e => setOrgName(e.target.value)}
                required
                className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                placeholder="My Organization"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={creating} className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 px-4 py-2 rounded-xl text-sm font-medium transition disabled:opacity-50">
                {creating ? 'Creating...' : 'Create'}
              </button>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-300 px-4 py-2 text-sm transition">
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {projects.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-12 text-center">
          <FolderKanban className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-300">No projects yet</h3>
          <p className="text-sm text-slate-500 mt-1">Create your first project to get started</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {projects.map(proj => (
            <button
              key={proj.id}
              onClick={() => openProject(proj)}
              className="bg-slate-900/40 border border-slate-800 hover:border-cyan-500/40 rounded-2xl p-5 flex items-center justify-between group transition text-left"
            >
              <div className="flex items-center gap-4">
                <div className="bg-cyan-500/10 p-3 rounded-xl border border-cyan-500/20">
                  <FolderKanban className="h-5 w-5 text-cyan-400" />
                </div>
                <div>
                  <h3 className="font-semibold text-white group-hover:text-cyan-400 transition">{proj.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Created {new Date(proj.createdAt).toLocaleDateString()}</p>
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
