import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { setAccess } from '../config/permissions';
import { claimBrowser, clearAccountData } from '../utils/accountStorage';

let signedInId = null   // who the plan and feature flags were loaded for (config/features.js)

const AuthContext = createContext();
const API_URL = import.meta.env.VITE_API_URL || '';

// ─── Global apiFetch: credentials:include (HttpOnly cookie), auto-logout on 401/403 ──
// Import and use this instead of raw fetch() for all protected API calls
export async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
        ...options,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...options.headers }
    });

    // 428 = this action needs a second person's approval (two-person rule):
    // the approval dialog asks for it, waits, and runs the request again once
    // approved — the caller just gets the final answer.
    if (res.status === 428 && !options.skipApprovalGate && typeof window.__kubeezApprovalGate === 'function') {
        const info = await res.clone().json().catch(() => null);
        if (info?.approvalRequired) return window.__kubeezApprovalGate({ url, options, info, response: res });
    }

    // a feature outside the plan: the shell shows "upgrade your plan" (the caller still gets the answer)
    if (res.status === 402 && typeof window !== 'undefined') {
        res.clone().json().then(d => { if (d?.code === 'UPGRADE_REQUIRED') window.dispatchEvent(new CustomEvent('kubeez:upgrade', { detail: d })) }).catch(() => { })
    }

    // Only auto-logout on 401 (auth failure). 402 = limit/upgrade, 403 = permission —
    // those are real API responses the caller must handle, not session expiry.
    if (res.status === 401) {
        window.__kubeezSessionEnded?.();
    }

    // An error page instead of KubeEZ's answer (Cloudflare or the web server in
    // front gave up): hand the caller a readable error, not "Unexpected token '<'"
    if (res.status >= 400 && !/json/i.test(res.headers.get('content-type') || '')) {
        const s = res.status;
        const error = [502, 503, 504, 520, 521, 522, 523, 524].includes(s)
            ? `The KubeEZ server did not answer (HTTP ${s}). It may be restarting, or a cluster it was asking is off or unreachable. Try again in a minute.`
            : `The server answered HTTP ${s}.`;
        return new Response(JSON.stringify({ error, code: 'NOT_KUBEEZ_ANSWER' }), { status: s, headers: { 'Content-Type': 'application/json' } });
    }

    return res;
}

export const AuthProvider = ({ children }) => {
    const [user, setUserState] = useState(null);
    // a different person than last time on this browser: their data is dropped first
    const setUser = (u) => {
        if (u?.id) claimBrowser(u.id);
        const id = u?.id || null;
        if (id !== signedInId) { signedInId = id; window.dispatchEvent(new CustomEvent('kz-user', { detail: id })); }
        setUserState(u);
    };
    const [isAuthenticated, setIsAuthenticated] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isSetupRequired, setIsSetupRequired] = useState(false);
    // the member's real access (custom roles, cluster rules) — used by can()
    const [access, setAccessState] = useState(null);
    const refreshAccess = async () => {
        try {
            const r = await apiFetch(`${API_URL}/api/rbac/me`);
            const a = r.ok ? await r.json() : null;
            setAccess(a); setAccessState(a);
        } catch (_) { /* keep the last known access */ }
    };
    useEffect(() => { if (isAuthenticated) refreshAccess(); else { setAccess(null); setAccessState(null); } }, [isAuthenticated, user?.role]);

    useEffect(() => {
        checkAuthStatus();
    }, []);

    const [serverDown, setServerDown] = useState(false);   // signed in last time, but the server does not answer
    const [notice, setNotice] = useState('');              // shown on the sign-in page
    const signedIn = useRef(false);
    signedIn.current = isAuthenticated;
    const forget = () => {
        localStorage.removeItem('user');
        clearAccountData();
        setUser(null);
        setIsAuthenticated(false);
    };

    const logout = async () => {
        try {
            await fetch(`${API_URL}/api/auth/logout`, { method: 'POST', credentials: 'include' });
        } catch (_) { /* ignore network errors on logout */ }
        setNotice('');
        forget();
        // the public page, freshly loaded
        if (window.location.pathname !== '/') window.location.href = '/';
    };

    // The session ended by itself (time, password change, access taken away). The address stays:
    // signing in again continues on the same page. Answers that arrive later change nothing.
    window.__kubeezSessionEnded = () => {
        if (!signedIn.current) return;
        signedIn.current = false;
        setNotice('Your session has ended — sign in again to continue.');
        forget();
    };

    const checkAuthStatus = async () => {
        let stored = null;
        try { stored = JSON.parse(localStorage.getItem('user')); } catch (_) { /* not readable: none */ }
        // back from "Continue with Google / GitHub": a session cookie, maybe no stored user yet
        const back = new URLSearchParams(window.location.search).get('signed_in') === '1';
        try {
            const statusRes = await fetch(`${API_URL}/api/auth/status`);
            if (statusRes.ok) setIsSetupRequired(!!(await statusRes.json()).setupRequired);
            if (stored || back) {
                const meRes = await fetch(`${API_URL}/api/auth/me`, { credentials: 'include' });
                if (meRes.ok) {
                    const me = await meRes.json();
                    const info = { id: me.id, username: me.username, role: me.role, orgId: me.orgId };
                    localStorage.setItem('user', JSON.stringify(info));
                    setUser({ ...info, ...me });
                    setIsAuthenticated(true);
                } else if (meRes.status === 401) {
                    localStorage.removeItem('user');
                    if (stored) setNotice('Your session has ended — sign in again to continue.');
                } else throw new Error(`HTTP ${meRes.status}`);   // restarting, too many requests: still signed in
                if (back) window.history.replaceState(null, '', window.location.pathname);
            }
            setServerDown(false);
        } catch (e) {
            console.error('Auth check failed', e);
            setServerDown(!!(stored || back));
        } finally {
            setIsLoading(false);
        }
    };
    // the server was not there: ask again until it is
    useEffect(() => {
        if (!serverDown) return;
        const t = setInterval(checkAuthStatus, 5000);
        return () => clearInterval(t);
    }, [serverDown]);
    useEffect(() => { if (isAuthenticated) setNotice(''); }, [isAuthenticated]);

    const login = async (username, password) => {
        const res = await fetch(`${API_URL}/api/auth/login`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        const data = await res.json().catch(() => ({}));
        // the email of this sign-up is not confirmed yet: the page asks for the code
        if (!res.ok) throw Object.assign(new Error(data.error || 'Login failed'), { code: data.code, identifier: data.identifier });

        const userInfo = {
            id: data.user?.id,
            username: data.user?.username || username,
            role: data.user?.role || 'admin',
            orgId: data.user?.orgId,
            weakPassword: !!data.user?.weakPassword,  // components/shell/WeakPasswordNotice.jsx
            vendor: !!data.user?.vendor               // may open the Vendor Portal (server decides)
        };
        localStorage.setItem('user', JSON.stringify(userInfo));
        setUser(userInfo);
        setIsAuthenticated(true);
    };

    const register = async (username, password, email, captchaToken) => {
        const res = await fetch(`${API_URL}/api/auth/register`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password, email, captchaToken })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Registration failed');
        // a code went to the email; the workspace opens once it is entered
        if (data.verificationRequired) return { verificationRequired: true, identifier: data.identifier, email: data.email };

        const userInfo = {
            id: data.user?.id,
            username: data.user?.username || username,
            role: data.user?.role || 'user',
            orgId: data.user?.orgId
        };
        localStorage.setItem('user', JSON.stringify(userInfo));
        setUser(userInfo);
        setIsAuthenticated(true);
        setIsSetupRequired(false);
    };

    // the emailed 6-digit code of a new sign-up → signed in
    const verifyEmail = async (identifier, code) => {
        const res = await fetch(`${API_URL}/api/auth/verify-email`, {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, code })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || 'Could not confirm the email'), { code: data.code });
        const userInfo = { id: data.user?.id, username: data.user?.username || identifier, role: data.user?.role || 'admin', orgId: data.user?.orgId };
        localStorage.setItem('user', JSON.stringify(userInfo));
        setUser(userInfo);
        setIsAuthenticated(true);
        setIsSetupRequired(false);
    };

    const resendVerification = async (identifier, captchaToken) => {
        const res = await fetch(`${API_URL}/api/auth/resend-verification`, {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, captchaToken })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send a new code');
    };

    const setup = async (username, password, email) => {
        const res = await fetch(`${API_URL}/api/auth/setup`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password, email })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Setup failed');

        const userInfo = {
            id: data.user?.id,
            username: data.user?.username || username,
            role: data.user?.role || 'admin',
            orgId: data.user?.orgId
        };
        localStorage.setItem('user', JSON.stringify(userInfo));
        setUser(userInfo);
        setIsAuthenticated(true);
        setIsSetupRequired(false);
    };

    const forgotPassword = async (identifier, captchaToken) => {
        const res = await fetch(`${API_URL}/api/auth/forgot-password`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, captchaToken })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to send reset email');
    };

    // Step 2: the emailed code → a one-time ticket for step 3
    const verifyResetCode = async (identifier, code) => {
        const res = await fetch(`${API_URL}/api/auth/verify-reset-code`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, code })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || 'Could not check the code'), { code: data.code });
        return data.ticket;
    };

    const resetPassword = async (identifier, ticket, newPassword) => {
        const res = await fetch(`${API_URL}/api/auth/reset-password`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, ticket, newPassword })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || 'Password reset failed'), { code: data.code });
    };

    return (
        <AuthContext.Provider value={{ user, isAuthenticated, isLoading, isSetupRequired, login, register, setup, logout, forgotPassword, verifyResetCode, resetPassword, access, refreshAccess, verifyEmail, resendVerification, serverDown, retry: checkAuthStatus, notice }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);
