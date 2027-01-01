import { useState } from 'react'
import { Lock, Eye, EyeOff, Loader2, Check, AlertTriangle } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { json } from '../../utils/useList'

// the same rule as the server (backend/src/utils/passwordPolicy.js)
export function passwordProblem(p) {
    if (p.length < 8) return 'At least 8 characters'
    if (p.length > 128) return 'At most 128 characters'
    if (/^(.)\1+$/.test(p) || /^(password|12345678|123456789|qwertyui|letmein1)$/i.test(p)) return 'Too easy to guess'
    return null
}

export default function PasswordPanel({ user }) {
    const [f, setF] = useState({ current: '', next: '', again: '' })
    const [show, setShow] = useState(false)
    const [busy, setBusy] = useState(false)
    const [result, setResult] = useState(null)   // { ok, text }
    const problem = f.next ? passwordProblem(f.next) : null
    const differs = !!f.again && f.next !== f.again
    const same = !!f.next && f.next === f.current
    const ready = f.current && f.next && f.again && !problem && !differs && !same
    const save = async (e) => {
        e.preventDefault()
        if (!ready || busy) return
        setBusy(true); setResult(null)
        try {
            await json(await apiFetch('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: f.current, newPassword: f.next }) }))
            setF({ current: '', next: '', again: '' }); setResult({ ok: true, text: 'Password changed. Other devices have to sign in again.' })
        } catch (err) { setResult({ ok: false, text: err.message }) }
        setBusy(false)
    }
    const field = (k, label, autoComplete, note) => (
        <div>
            <label htmlFor={`pw-${k}`} className="kz-label">{label}</label>
            <input id={`pw-${k}`} type={show ? 'text' : 'password'} autoComplete={autoComplete} className="kz-input" value={f[k]} onChange={e => { const v = e.target.value; setF(x => ({ ...x, [k]: v })); setResult(null) }} aria-describedby={note ? `pw-${k}-note` : undefined} aria-invalid={!!note} />
            {note && <p id={`pw-${k}-note`} className="mt-1 flex items-center gap-1 text-[11px] text-amber-200"><AlertTriangle className="w-3 h-3" />{note}</p>}
        </div>
    )
    return (
        <section className="kz-card p-5 max-w-lg">
            <div className="flex items-start gap-3"><Lock className="w-5 h-5 text-blue-300 mt-0.5" /><div><h2 className="text-base font-semibold text-white">Change your password</h2><p className="text-xs text-slate-400">Of your own account, {user.username}.</p></div></div>
            {user.passwordSet === false ? (
                <p className="mt-4 text-sm text-slate-300">Your account has no password: you sign in with a provider (Google, GitHub or SSO). To add one, sign out and choose <b className="text-white">Forgot password</b> on the sign-in page — a code comes to your email.</p>
            ) : (
                <form onSubmit={save} className="mt-4 space-y-4">
                    <input type="text" name="username" autoComplete="username" value={user.username || ''} readOnly hidden />
                    {field('current', 'Current password', 'current-password')}
                    {field('next', 'New password', 'new-password', problem || (same ? 'The same as your current password' : null))}
                    {!problem && f.next && !same && <p className="!mt-1.5 text-[11px] text-slate-400">{f.next.length < 12 ? 'OK. Longer is safer — a few words in a row are easy to remember.' : 'Good length.'}</p>}
                    {field('again', 'New password again', 'new-password', differs ? 'The two are not the same' : null)}
                    {result && <p role={result.ok ? 'status' : 'alert'} className={`flex items-start gap-1.5 text-xs ${result.ok ? 'text-emerald-300' : 'text-red-300'}`}>{result.ok ? <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}{result.text}</p>}
                    <div className="flex flex-wrap items-center gap-3">
                        <button type="submit" disabled={!ready || busy} className="kz-btn-primary !py-2.5">{busy && <Loader2 className="w-4 h-4 animate-spin" />}Change password</button>
                        <button type="button" onClick={() => setShow(s => !s)} aria-pressed={show} className="kz-btn-ghost !py-2.5 !text-xs">{show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}{show ? 'Hide' : 'Show'}</button>
                    </div>
                </form>
            )}
        </section>
    )
}
