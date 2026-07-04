import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { clearTokens, setOnLogout, loginApi, getAccessToken } from '../lib/api';

interface User {
  id: string;
  email: string;
  name?: string;
}

interface AuthCtx {
  user: User | null;
  isAuthenticated: boolean;
  projectRole: string | null;
  projectId: string | null;
  setProjectRole: (role: string | null) => void;
  setProjectId: (id: string | null) => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthCtx>({
  user: null,
  isAuthenticated: false,
  projectRole: null,
  projectId: null,
  setProjectRole: () => {},
  setProjectId: () => {},
  login: async () => {},
  logout: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [projectRole, setProjectRole] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);

  const logout = useCallback(() => {
    clearTokens();
    setUser(null);
    setProjectRole(null);
    setProjectId(null);
  }, []);

  useEffect(() => {
    setOnLogout(logout);
  }, [logout]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await loginApi(email, password);
    setUser(data.user);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user && !!getAccessToken(),
        projectRole,
        projectId,
        setProjectRole,
        setProjectId,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
