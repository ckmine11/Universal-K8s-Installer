import { useState, useEffect, useCallback, Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useAuth, apiFetch } from '../context/AuthContext'
import { useToast } from '../components/ToastProvider'
import { PageTitle } from '../components/ui/PageHeader'
import {
    Users, Shield, User, Trash2, Crown, RefreshCw, Loader2,
    Lock, AlertTriangle, Check, Clock, Eye, Wrench,
    KeyRound, Search, UserX, X, Layers, Download, ShieldCheck, Sparkles, EyeOff
} from 'lucide-react'
import RolesPanel from '../components/team/RolesPanel'
import ClusterAccessDialog from '../components/team/ClusterAccessDialog'
import Dialog, { useAsk } from '../components/ui/Dialog'
import FormDialog, { Field } from '../components/ui/FormDialog'
import LoadError from '../components/ui/LoadError'
import { passwordProblem } from '../components/settings/PasswordPanel'
import { json } from '../utils/useList'

// Role metadata — single source for labels/colors/descriptions on the client
const ROLE_META = {
    superadmin: { label: 'Super Admin', icon: Crown, color: 'text-violet-300 bg-violet-500/10 border-violet-500/20', desc: 'Runs the whole KubeEZ platform.' },
    admin:   { label: 'Org Admin', icon: Crown,  color: 'text-amber-400 bg-amber-500/10 border-amber-500/20',   desc: 'Full control: clusters, team, billing.' },
    operator: { label: 'Operator',  icon: Wrench, color: 'text-blue-400 bg-blue-500/10 border-blue-500/20',      desc: 'Create & manage clusters/add-ons. No team or billing.' },
    viewer:   { label: 'Viewer',    icon: Eye,    color: 'text-slate-300 bg-white/5 border-white/10',            desc: 'Read-only access to clusters & health.' }
}

// ─── Role Badge ───────────────────────────────────────────────────
const CUSTOM_META = { icon: ShieldCheck, color: 'text-sky-200 bg-sky-500/10 border-sky-400/25' }
// KubeEZ AI per member: only admins have it by default — an admin gives it
const AI_LEVELS = [
    { key: 'none', name: 'No AI', hint: 'KubeEZ AI is hidden for this member' },
    { key: 'ask', name: 'Ask AI', hint: 'Ask AI, explanations, summaries, Create YAML — nothing is changed' },
    { key: 'apply', name: 'Ask & apply', hint: 'Also applies AI-written YAML and AI fixes — only where their role has Kubernetes edit access' }
]

function RoleBadge({ role, name }) {
    const meta = ROLE_META[role] || { ...CUSTOM_META, label: name || 'Custom role' }
    const Icon = meta.icon
    return (
        <span className={`flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-lg border ${meta.color}`}>
            <Icon className="w-3 h-3" />
            {meta.label}
        </span>
    )
}

// ─── Reset a member's password ────────────────────────────────────
// neither dialog is a login form: password managers are asked not to fill in your own saved login
const noFill = { autoComplete: 'off', spellCheck: false, 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' }
const post = async (url, method, body) => json(await apiFetch(url, { method, body: body ? JSON.stringify(body) : undefined }))

function Password({ id, value, onChange, name }) {
    const [show, setShow] = useState(false)
    return (
        <div className="relative">
            <input id={id} type={show ? 'text' : 'password'} name={name} {...noFill} autoComplete="new-password" className="kz-input !pr-11" value={value} onChange={onChange} />
            <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white">{show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
        </div>
    )
}

function ResetPasswordModal({ user, onClose }) {
    const { toast } = useToast()
    return (
        <FormDialog title={`Set a new password for ${user.username}`} icon={KeyRound} label="Set password" onClose={onClose} initial={{ password: '' }} ready={f => !passwordProblem(f.password)}
            submit={async f => { const d = await post(`/api/admin/users/${user.id}/reset-password`, 'POST', { newPassword: f.password }); toast({ title: 'Password set', message: d.message, type: 'success' }) }}>
            {(f, set) => <Field label="New password" wide hint={f.password && passwordProblem(f.password) ? passwordProblem(f.password) : `At least 8 characters. Give it to ${user.username} in person; they are signed out everywhere.`}>{id => <Password id={id} name="new-password" value={f.password} onChange={e => set({ password: e.target.value })} />}</Field>}
        </FormDialog>
    )
}

// ─── Add a member ─────────────────────────────────────────────────
function CreateUserModal({ onClose, onSuccess, roleOptions }) {
    const { toast } = useToast()
    return (
        <FormDialog title="Add a team member" subtitle="They sign in with this username and password" icon={User} label="Add member" onClose={onClose}
            initial={{ username: '', email: '', password: '', role: 'viewer', aiAccess: 'none' }}
            ready={f => f.username.trim() && /\S+@\S+\.\S+/.test(f.email) && !passwordProblem(f.password)}
            submit={async f => { await post('/api/admin/users', 'POST', { ...f, username: f.username.trim(), email: f.email.trim(), aiAccess: f.role === 'admin' ? 'none' : f.aiAccess }); toast({ title: 'Member added', message: `${f.username.trim()} can sign in now.`, type: 'success' }); onSuccess() }}>
            {(f, set) => <>
                <Field label="Username" hint="3–32 letters, numbers, dot, dash or underscore.">{id => <input id={id} name="new-member-username" {...noFill} className="kz-input" value={f.username} onChange={e => set({ username: e.target.value })} />}</Field>
                <Field label="Email">{id => <input id={id} type="email" name="new-member-email" {...noFill} className="kz-input" value={f.email} onChange={e => set({ email: e.target.value })} />}</Field>
                <Field label="Password" wide hint={f.password && passwordProblem(f.password) ? passwordProblem(f.password) : 'At least 8 characters — they can change it under Settings.'}>{id => <Password id={id} name="new-member-password" value={f.password} onChange={e => set({ password: e.target.value })} />}</Field>
                <Field label="Role" hint={roleOptions.find(r => r.key === f.role)?.description}>{id => <select id={id} className="kz-input" value={f.role} onChange={e => set({ role: e.target.value })}>{roleOptions.map(r => <option key={r.key} value={r.key}>{r.name}{r.custom ? ' (custom)' : ''}</option>)}</select>}</Field>
                {f.role !== 'admin' && <Field label="KubeEZ AI" hint={AI_LEVELS.find(l => l.key === f.aiAccess)?.hint}>{id => <select id={id} className="kz-input" value={f.aiAccess} onChange={e => set({ aiAccess: e.target.value })}>{AI_LEVELS.map(l => <option key={l.key} value={l.key}>{l.name}</option>)}</select>}</Field>}
            </>}
        </FormDialog>
    )
}

// ─── User Card ─────────────────────────────────────────────────────
const AI_BADGE = { ask: 'AI: ask', apply: 'AI: ask & apply' }

function AiAccess({ userItem, onRefresh }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const fromRole = userItem.ai !== 'none' && (userItem.aiAccess || 'none') === 'none'   // a custom role that includes AI
    const change = async (level) => {
        setSaving(true)
        try {
            const res = await apiFetch(`/api/admin/users/${userItem.id}/ai-access`, { method: 'PUT', body: JSON.stringify({ aiAccess: level }) })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error)
            toast({ title: 'AI access updated', message: data.message, type: 'success' })
            onRefresh()
        } catch (err) { toast({ title: 'Error', message: err.message, type: 'error' }) } finally { setSaving(false) }
    }
    return (
        <div className="mt-3 flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-violet-300 shrink-0" />
            <label className="text-[11px] text-slate-400 shrink-0" htmlFor={`ai-${userItem.id}`}>KubeEZ AI</label>
            <select id={`ai-${userItem.id}`} value={userItem.aiAccess || 'none'} disabled={saving} onChange={e => change(e.target.value)}
                title={AI_LEVELS.find(l => l.key === (userItem.aiAccess || 'none'))?.hint}
                className="flex-1 py-1.5 pl-2 pr-6 rounded-lg text-[11px] font-semibold bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 outline-none disabled:opacity-50">
                {AI_LEVELS.map(l => <option key={l.key} value={l.key}>{l.key === 'none' && fromRole ? `From their role (${userItem.ai === 'apply' ? 'Ask & apply' : 'Ask AI'})` : l.name}</option>)}
            </select>
            {saving && <Loader2 className="w-3 h-3 animate-spin text-slate-400" />}
        </div>
    )
}

function UserCard({ userItem, currentUser, onRefresh, roleOptions, onClusterAccess }) {
    const { toast } = useToast()
    const [ask, question] = useAsk()
    const [deleting, setDeleting] = useState(false)
    const [changingRole, setChangingRole] = useState(false)
    const [showResetPwd, setShowResetPwd] = useState(false)

    const isSelf = userItem.id === currentUser?.id
    const isRoot = userItem.role === 'superadmin'
    // the owner's and the platform super admin's accounts are not changed from here (the server refuses too)
    const isBoss = currentUser?.role === 'superadmin'
    const fixed = !isSelf && !isBoss && (isRoot ? 'Runs the whole KubeEZ server. This account cannot be changed from a workspace.' : userItem.isOwner ? 'Workspace owner — holds the plan and billing. Only the owner can change this account.' : null)

    const timeSince = (isoDate) => {
        if (!isoDate) return 'Unknown'
        const seconds = Math.floor((Date.now() - new Date(isoDate)) / 1000)
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
        return new Date(isoDate).toLocaleDateString()
    }

    const handleRoleChange = async (newRole) => {
        if (newRole === userItem.role) return
        const name = roleOptions.find(r => r.key === newRole)?.name || newRole
        if (!await ask({
            title: `Make ${userItem.username} ${name}?`, confirm: 'Change role', danger: newRole === 'admin',
            text: [newRole === 'admin' ? 'An admin may do everything: every cluster, the team, alerts and the plan.' : roleOptions.find(r => r.key === newRole)?.description, newRole === 'admin' && userItem.clusterAccess?.length ? 'The rules for single clusters no longer limit them.' : 'It applies right away.'].filter(Boolean).join('\n')
        })) return
        setChangingRole(true)
        try {
            const res = await apiFetch(`/api/admin/users/${userItem.id}/role`, {
                method: 'PUT',
                body: JSON.stringify({ role: newRole })
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error)
            toast({ title: 'Role Updated', message: `${userItem.username} is now ${roleOptions.find(r => r.key === newRole)?.name || newRole}`, type: 'success' })
            onRefresh()
        } catch (err) {
            toast({ title: 'Error', message: err.message, type: 'error' })
        } finally {
            setChangingRole(false)
        }
    }

    const handleDelete = async () => {
        if (!await ask({ title: `Remove ${userItem.username}?`, text: 'They are signed out and can no longer use this workspace. Clusters stay. This cannot be undone.', confirm: 'Remove member', danger: true })) return
        setDeleting(true)
        try {
            const res = await apiFetch(`/api/admin/users/${userItem.id}`, {
                method: 'DELETE'
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error)
            toast({ title: 'Member removed', message: data.message, type: 'success' })
            onRefresh()
        } catch (err) {
            toast({ title: 'Error', message: err.message, type: 'error' })
        } finally {
            setDeleting(false)
        }
    }

    return (
        <>
            {question}
            {showResetPwd && <ResetPasswordModal user={userItem} onClose={() => setShowResetPwd(false)} />}
            <div className={`glass rounded-3xl border p-6 transition-all duration-300 relative ${
                isSelf ? 'border-blue-500/20 bg-blue-500/5' : 'border-white/5'
            }`}>
                {isSelf && (
                    <span className="absolute top-4 right-4 text-[9px] font-black uppercase tracking-widest text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-full">
                        You
                    </span>
                )}

                <div className="flex items-start gap-4">
                    {/* Avatar */}
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-black text-lg border shrink-0 ${
                        userItem.role === 'admin'
                            ? 'bg-amber-500/15 border-amber-500/20 text-amber-400'
                            : 'bg-white/5 border-white/10 text-slate-400'
                    }`}>
                        {userItem.username.charAt(0).toUpperCase()}
                    </div>

                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                            <span className="font-black text-white break-all">{userItem.username}</span>
                            <RoleBadge role={userItem.role} name={userItem.roleName} />
                            {!!userItem.clusterAccess?.length && (
                                <span title="Has a different role on some clusters" className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-200 bg-sky-500/10 border border-sky-400/20 px-2 py-0.5 rounded-full">
                                    <Layers className="w-3 h-3" /> {userItem.clusterAccess.length} cluster rule{userItem.clusterAccess.length > 1 ? 's' : ''}
                                </span>
                            )}
                            {AI_BADGE[userItem.ai] && (
                                <span title={userItem.role === 'admin' ? 'Admins always have KubeEZ AI' : 'Can use KubeEZ AI'} className="inline-flex items-center gap-1 text-[10px] font-semibold text-violet-200 bg-violet-500/10 border border-violet-400/20 px-2 py-0.5 rounded-full">
                                    <Sparkles className="w-3 h-3" /> {AI_BADGE[userItem.ai]}
                                </span>
                            )}
                            {userItem.isOwner && (
                                <span title="Holds the plan and billing — other admins cannot change this account"
                                    className="text-[9px] font-black uppercase tracking-widest text-slate-300 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full">Owner</span>
                            )}
                        </div>
                        {userItem.email && <p className="text-xs text-slate-400 break-all">{userItem.email}</p>}
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                            <Clock className="w-3 h-3" />
                            Joined {timeSince(userItem.createdAt)} · {userItem.lastLoginAt ? `signed in ${timeSince(userItem.lastLoginAt)}` : 'has not signed in yet'}
                        </div>
                        {userItem.suspended && <p className="mt-1 text-[11px] font-semibold text-red-300">Suspended — cannot sign in</p>}
                        {userItem.roleMissing && <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-200"><AlertTriangle className="w-3 h-3 shrink-0" />Their role was deleted: read-only until you pick another one</p>}
                    </div>
                </div>

                {/* Actions — the workspace owner's account can only be changed by the owner */}
                {fixed && <p className="mt-5 pt-5 border-t border-white/5 text-[11px] text-slate-500">{fixed}</p>}
                {!isSelf && !fixed && (
                    <div className="flex items-center gap-2 mt-5 pt-5 border-t border-white/5">
                        {/* Role selector */}
                        <div className="flex-1 relative">
                            <select
                                value={userItem.role}
                                onChange={e => handleRoleChange(e.target.value)}
                                disabled={changingRole}
                                className="w-full py-2.5 pl-3 pr-8 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 outline-none transition-all appearance-none cursor-pointer disabled:opacity-50"
                                aria-label={`Role of ${userItem.username}`}
                            >
                                {!roleOptions.some(r => r.key === userItem.role) && <option value={userItem.role} disabled>{userItem.roleMissing ? 'Deleted role — pick another' : userItem.roleName || userItem.role}</option>}
                                {roleOptions.map(r => (
                                    <option key={r.key} value={r.key}>{r.name}{r.custom ? ' (custom)' : ''}</option>
                                ))}
                            </select>
                            {changingRole && <Loader2 className="w-3 h-3 animate-spin absolute right-8 top-1/2 -translate-y-1/2 text-slate-400" />}
                        </div>

                        {/* Cluster access: a different role on some clusters (not for admins — they have everything) */}
                        {userItem.role !== 'admin' && (
                            <button onClick={() => onClusterAccess(userItem)}
                                className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-slate-400 hover:text-white transition-all"
                                title="Cluster access — a different role on some clusters" aria-label={`Cluster access of ${userItem.username}`}>
                                <Layers className="w-3.5 h-3.5" />
                            </button>
                        )}

                        {/* Reset Password */}
                        <button
                            onClick={() => setShowResetPwd(true)}
                            className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-slate-400 hover:text-white transition-all"
                            title="Set a new password" aria-label={`Set a new password for ${userItem.username}`}
                        >
                            <KeyRound className="w-3.5 h-3.5" />
                        </button>

                        {/* Delete */}
                        <button onClick={handleDelete} disabled={deleting} title="Remove member" aria-label={`Remove ${userItem.username}`}
                            className="py-2.5 px-3 rounded-xl text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-all">
                            {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                    </div>
                )}
                {!isSelf && !fixed && !isRoot && userItem.role !== 'admin' && <AiAccess userItem={userItem} onRefresh={onRefresh} />}
            </div>
        </>
    )
}

// ─── Main Admin Users Page ────────────────────────────────────────
export default function AdminUsers() {
    const { user: currentUser } = useAuth()
    const { toast } = useToast()
    const [users, setUsers] = useState(null)
    const [error, setError] = useState(null)
    const [rolesError, setRolesError] = useState(null)
    const [seats, setSeats] = useState({ used: 0, max: 1 })
    const [rbac, setRbac] = useState(null)
    const [rolesMeta, setRolesMeta] = useState(null)
    const [clusters, setClusters] = useState(null)   // null: not known — no access dialog then, it would drop the rules
    const [showMatrix, setShowMatrix] = useState(false)
    const [refreshing, setRefreshing] = useState(false)
    const [search, setSearch] = useState('')
    const [filterRole, setFilterRole] = useState('all')
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [accessFor, setAccessFor] = useState(null)
    const [tab, setTab] = useState(() => new URLSearchParams(window.location.search).get('tab') === 'roles' ? 'roles' : 'members')
    const isAdmin = currentUser && (currentUser.role === 'admin' || currentUser.role === 'superadmin')

    const fetchUsers = useCallback(async (isRefresh = false) => {
        if (isRefresh) setRefreshing(true)
        try {
            const data = await json(await apiFetch('/api/admin/users'))
            setError(null)
            setUsers(Array.isArray(data) ? data : (data.users || []))
            if (data.seats) setSeats(data.seats)
        } catch (err) {
            setError(err.message)
        } finally {
            setRefreshing(false)
        }
    }, [])
    const fetchRoles = useCallback(async () => {
        // each on its own: one that fails does not take the others with it
        const [r, b, c] = await Promise.allSettled(['/api/roles', '/api/rbac', '/api/clusters/list'].map(async u => json(await apiFetch(u))))
        if (r.status === 'fulfilled') setRolesMeta(r.value)
        setRolesError(r.status === 'rejected' ? r.reason.message : null)
        if (b.status === 'fulfilled') setRbac(b.value)
        setClusters(c.status === 'fulfilled' && Array.isArray(c.value) ? c.value.map(x => ({ id: x.id, clusterName: x.clusterName || x.id, labels: x.labels || {} })) : null)
    }, [])
    const refreshAll = () => { fetchUsers(true); fetchRoles() }

    useEffect(() => { if (isAdmin) { fetchUsers(); fetchRoles() } }, [isAdmin])
    useEffect(() => { const p = new URLSearchParams(window.location.search); p.set('tab', tab); window.history.replaceState(null, '', `${window.location.pathname}?${p}`) }, [tab])

    // RBAC guard — only Org Admins / Super Admins may manage the team.
    if (!isAdmin) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4">
                <div className="p-5 bg-rose-500/10 border border-rose-500/20 rounded-3xl mb-6">
                    <Lock className="w-10 h-10 text-rose-400" />
                </div>
                <h1 className="text-2xl font-black text-white mb-2">Access Restricted</h1>
                <p className="text-slate-400 max-w-md mb-1">Team &amp; role management is available to workspace admins only.</p>
                <a href="/" className="mt-7 px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold transition-all">Back to Dashboard</a>
            </div>
        )
    }

    // every role a member can have: built-in first, then the workspace's own
    const roleOptions = [
        ...(rolesMeta?.builtin || [{ key: 'admin', name: 'Org Admin' }, { key: 'operator', name: 'Operator' }, { key: 'viewer', name: 'Viewer' }])
            .map(b => ({ key: b.key, name: b.name, description: ROLE_META[b.key]?.desc || b.description })),
        ...(rolesMeta?.custom || []).map(r => ({ key: r.key, name: r.name, description: r.description, custom: true }))
    ]

    const exportReview = async () => {
        try {
            const r = await apiFetch('/api/admin/access-review?format=csv')
            if (!r.ok) throw new Error('Could not build the access review')
            const url = URL.createObjectURL(await r.blob())
            const a = document.createElement('a'); a.href = url; a.download = `kubeez-access-review-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            toast({ title: 'Access review downloaded', message: 'Who has what, on which cluster — keep it with your audit evidence.', type: 'success' })
        } catch (e) { toast({ title: 'Access review', message: e.message, type: 'error' }) }
    }

    // max null = no seat limit (a self-hosted license)
    const seatsFull = seats.max != null && seats.used >= seats.max
    const all = users || [], q = search.trim().toLowerCase()
    const filtered = all.filter(u => {
        const matchSearch = `${u.username} ${u.email || ''}`.toLowerCase().includes(q)
        const matchRole = filterRole === 'all' || (filterRole === 'custom' ? u.role.startsWith('custom:') : u.role === filterRole)
        return matchSearch && matchRole
    })
    const adminCount = all.filter(u => u.role === 'admin').length
    const builtinOthers = all.filter(u => u.role === 'operator' || u.role === 'viewer').length
    const customCount = all.filter(u => u.role.startsWith('custom:')).length
    const withRules = all.filter(u => u.clusterAccess?.length).length

    return (
        <div className="max-w-7xl mx-auto">
            {/* Header */}
            <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
                <PageTitle icon={Users} eyebrow="Workspace" title="Team & Roles"
                    description={<>Who is in the workspace, what each role may do, and where</>} />
                <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => setShowMatrix(true)} disabled={!rbac} className="kz-btn-ghost !py-2"><Shield className="w-4 h-4" /> Who can do what?</button>
                    <button onClick={exportReview} className="kz-btn-ghost !py-2" title="CSV: every member, every cluster, what they may do"><Download className="w-4 h-4" /> Access review</button>
                    {seatsFull ? <Link to="/pricing" className="kz-btn-ghost !py-2" title={`Your plan allows ${seats.max} member${seats.max === 1 ? '' : 's'}`}>All {seats.max} seat{seats.max === 1 ? '' : 's'} used — see plans</Link>
                        : <button onClick={() => setShowCreateModal(true)} disabled={!users} className="kz-btn-primary !py-2">+ Add member</button>}
                    <button onClick={refreshAll} disabled={refreshing} className="p-2.5 bg-white/5 hover:bg-white/10 border border-white/5 rounded-xl transition-all active:scale-95 text-slate-300" aria-label="Refresh">
                        <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                    </button>
                </div>
            </div>

            {/* Tabs */}
            <div className="mb-7 inline-flex rounded-2xl border border-white/10 bg-black/25 p-1" role="tablist">
                {[['members', 'Members', Users], ['roles', 'Roles', ShieldCheck]].map(([k, label, Icon]) => (
                    <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                        className={`flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold transition ${tab === k ? 'bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.08)]' : 'text-slate-400 hover:text-white'}`}>
                        <Icon className="w-4 h-4" /> {label}
                        {k === 'roles' && !!rolesMeta?.custom?.length && <span className="rounded-full bg-blue-500/20 px-1.5 text-[10px] text-blue-200">{rolesMeta.custom.length}</span>}
                    </button>
                ))}
            </div>

            {tab === 'roles' ? (
                rolesMeta ? <RolesPanel meta={rolesMeta} onChanged={refreshAll} /> : rolesError ? <LoadError what="Could not load the roles" error={rolesError} onRetry={fetchRoles} /> : <div className="flex justify-center py-20"><Loader2 className="w-7 h-7 text-slate-500 animate-spin" /></div>
            ) : (<>
            {error && <LoadError className="mb-5" what="Could not load the members" error={error} onRetry={() => fetchUsers(true)} busy={refreshing} />}
            {users && (<>
            {/* Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
                {[
                    { label: 'Seats used', value: <>{seats.used}<span className="text-lg text-slate-600">/{seats.max ?? '∞'}</span></>, color: seatsFull ? 'text-amber-400' : 'text-white' },
                    { label: 'Admins', value: adminCount, color: 'text-amber-400' },
                    { label: 'Operators & viewers', value: builtinOthers, color: 'text-blue-300' },
                    { label: 'Custom roles · cluster rules', value: <>{customCount}<span className="text-lg text-slate-600"> · {withRules}</span></>, color: 'text-sky-300' },
                ].map(s => (
                    <div key={s.label} className="glass rounded-2xl border border-white/8 p-6">
                        <p className="text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1">{s.label}</p>
                        <p className={`text-3xl font-black ${s.color}`}>{s.value}</p>
                    </div>
                ))}
            </div>

            {/* Search & Filter */}
            <div className="flex flex-wrap items-center gap-4 mb-6">
                <div className="relative flex-1 min-w-[220px]">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input
                        type="search"
                        name="team-search"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="Search by name or email" aria-label="Search members"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        className="w-full pl-11 pr-4 py-3 bg-black/35 border border-white/5 focus:border-blue-500/40 rounded-2xl text-sm text-white placeholder-slate-600 outline-none transition-colors"
                    />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {['all', 'admin', 'operator', 'viewer', 'custom'].map(role => (
                        <button key={role} aria-pressed={filterRole === role} onClick={() => setFilterRole(role)}
                            className={`px-4 py-2.5 rounded-2xl text-xs font-semibold capitalize transition-all ${filterRole === role ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'bg-white/5 text-slate-400 hover:bg-white/10 border border-white/5'}`}>
                            {role}
                        </button>
                    ))}
                </div>
            </div>

            {/* Users Grid */}
            </>)}
            {!users ? !error && (
                <div className="flex flex-col items-center justify-center py-20 gap-4">
                    <Loader2 className="w-8 h-8 text-blue-400 animate-spin" />
                    <p className="text-xs text-slate-500">Loading members…</p>
                </div>
            ) : filtered.length === 0 ? (
                <div className="glass rounded-3xl border border-white/5 p-16 text-center">
                    <div className="p-5 bg-white/5 rounded-2xl border border-white/5 inline-flex mb-5">
                        <UserX className="w-10 h-10 text-slate-600" />
                    </div>
                    <p className="text-slate-400 font-bold mb-1">{search ? `No members found for "${search}"` : 'Nobody with this role yet'}</p>
                    <p className="text-xs text-slate-600">{search ? 'Try a different search term' : 'Invite a member, or give someone this role'}</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {filtered.map(u => (
                        <UserCard key={u.id} userItem={u} currentUser={currentUser} roleOptions={roleOptions}
                            onClusterAccess={(m) => rolesMeta && !rolesMeta.allowed
                                ? toast({ title: 'Pro feature', message: 'Per-cluster access is part of Pro. On Free, everyone has their role on every cluster.', type: 'info' })
                                : clusters ? setAccessFor(m) : toast({ title: 'The clusters could not be loaded', message: 'Refresh the page and try again.', type: 'error' })}
                            onRefresh={() => fetchUsers(true)} />
                    ))}
                </div>
            )}
            </>)}

            {showCreateModal && (
                <CreateUserModal roleOptions={roleOptions}
                    onClose={() => setShowCreateModal(false)}
                    onSuccess={() => { setShowCreateModal(false); fetchUsers(true) }}
                />
            )}
            {accessFor && (
                <ClusterAccessDialog member={accessFor} roleOptions={roleOptions} clusters={clusters}
                    onClose={() => setAccessFor(null)}
                    onSaved={() => { setAccessFor(null); fetchUsers(true); fetchRoles() }} />
            )}
            {showMatrix && rbac && (
                <PermissionsMatrixModal rbac={rbac} onClose={() => setShowMatrix(false)} />
            )}
        </div>
    )
}

// ─── Permissions Matrix (transparency) ────────────────────────────
function PermissionsMatrixModal({ rbac, onClose }) {
    const builtin = ['admin', 'operator', 'viewer'].map(r => ({ key: r, name: ROLE_META[r].label, has: (k, item) => item.roles.includes(r) }))
    const custom = (rbac.customRoles || []).map(c => ({ key: c.key, name: c.name, has: (k) => c.permissions.includes(k), custom: true }))
    const cols = [...builtin, ...custom]
    return (
        <Dialog title="Who can do what?" subtitle="Rules for single clusters can change it there (Members → Cluster access)." icon={Shield} width="max-w-5xl" onClose={onClose}>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-slate-500 text-[10px] uppercase tracking-widest">
                                <th className="text-left font-black py-2 min-w-[220px]">Capability</th>
                                {cols.map(c => <th key={c.key} className={`text-center font-black py-2 px-2 min-w-[84px] ${c.custom ? 'text-sky-300/90' : ''}`}>{c.name}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {rbac.matrix.map(group => (
                                <Fragment key={group.group}>
                                    <tr>
                                        <td colSpan={cols.length + 1} className="pt-4 pb-1 text-[10px] font-black uppercase tracking-widest text-blue-400">{group.group}</td>
                                    </tr>
                                    {group.items.map(item => (
                                        <tr key={item.key} className="border-t border-white/5">
                                            <td className="py-2.5 text-slate-300">{item.label}</td>
                                            {cols.map(c => (
                                                <td key={c.key} className="text-center">
                                                    {c.has(item.key, item)
                                                        ? <Check className="w-4 h-4 text-emerald-400 mx-auto" aria-label="yes" />
                                                        : <X className="w-3.5 h-3.5 text-slate-700 mx-auto" aria-label="no" />}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
        </Dialog>
    )
}
