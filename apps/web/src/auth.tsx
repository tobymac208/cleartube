import type { LoginInput, RegisterInput, User } from "@cleartube/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, ApiError } from "./api";
import { signInWithPasskey } from "./passkeys";

interface AuthState {
  /** undefined while the session is being checked; null when signed out. */
  user: User | null | undefined;
  login(input: LoginInput): Promise<void>;
  register(input: RegisterInput): Promise<void>;
  logout(): Promise<void>;
  loginWithPasskey(): Promise<void>;
  setUser(user: User | null): void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    api
      .me()
      .then((u) => !cancelled && setUser(u))
      .catch((err: unknown) => {
        if (cancelled) return;
        if (!(err instanceof ApiError && err.status === 401)) console.error(err);
        setUser(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (input: LoginInput) => setUser(await api.login(input)), []);
  const register = useCallback(
    async (input: RegisterInput) =>
      setUser(
        await api.register({
          ...input,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      ),
    [],
  );
  const loginWithPasskey = useCallback(async () => setUser(await signInWithPasskey()), []);
  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, login, register, logout, loginWithPasskey, setUser }),
    [user, login, register, logout, loginWithPasskey],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
