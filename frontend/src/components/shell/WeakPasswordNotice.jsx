import { useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import ChangePasswordDialog from './ChangePasswordDialog'

// The password works but does not meet the current rules (set before them, or
// by hand): asked to change it on every page until it is. The server decides
// (weakPassword from sign-in / /api/auth/me) and clears it on a new password.
export default function WeakPasswordNotice({ user }) {
    const [weak, setWeak] = useState(!!user?.weakPassword)
    const [open, setOpen] = useState(false)
    useEffect(() => { setWeak(!!user?.weakPassword) }, [user?.id, user?.weakPassword])
    if (!weak) return null
    const closed = () => {
        setOpen(false)
        apiFetch('/api/auth/me').then(r => r.ok ? r.json() : null).then(me => { if (me) setWeak(!!me.weakPassword) }).catch(() => { })
    }
    return (
        <div role="alert" className="mb-6 kz-card p-4 flex flex-wrap items-center gap-3 border-red-400/30 bg-red-500/[0.06]">
            {open && <ChangePasswordDialog onClose={closed} />}
            <KeyRound className="w-5 h-5 text-red-300 shrink-0" />
            <div className="flex-1 min-w-[16rem]">
                <p className="text-sm font-semibold text-white">Your password is too weak</p>
                <p className="text-xs text-slate-300">It does not meet the current rules (at least 8 characters, not a common password). Anyone who guesses it controls your clusters — change it now.</p>
            </div>
            <button onClick={() => setOpen(true)} className="kz-btn-primary !py-1.5 !text-xs"><KeyRound className="w-3.5 h-3.5" /> Change password</button>
        </div>
    )
}
