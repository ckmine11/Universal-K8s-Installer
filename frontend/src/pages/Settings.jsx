import { useState, useEffect, useRef } from 'react'
import { useSearchParams, Navigate } from 'react-router-dom'
import { SlidersHorizontal, Database, Lock, Key, Shield } from 'lucide-react'
import PageHeader from '../components/ui/PageHeader'
import { useToast } from '../components/ToastProvider'
import { useAuth } from '../context/AuthContext'
import { useList } from '../utils/useList'
import UpgradeDialog, { confirmCashfreeReturn } from '../components/billing/UpgradeDialog'
import ConfigBackups from '../components/settings/ConfigBackups'
import PlanPanel from '../components/settings/PlanPanel'
import PasswordPanel from '../components/settings/PasswordPanel'

// Workspace settings: backups of the cluster records, the plan, your password.
// What used to be here has its own page now — old links still arrive.
const MOVED = { alerts: '/alerts', ai: '/ai/settings', tenants: '/admin', health: '/admin' }

export default function Settings() {
    const { user } = useAuth()
    const [params] = useSearchParams()
    if (MOVED[params.get('tab')]) return <Navigate to={MOVED[params.get('tab')]} replace />
    // a member's own password is theirs to change; the rest is for admins
    return user ? <SettingsPage user={user} isAdmin={['admin', 'superadmin'].includes(user.role)} /> : null
}

function SettingsPage({ user, isAdmin }) {
    const { toast } = useToast()
    const [searchParams, setSearchParams] = useSearchParams()
    const [mode, setMode] = useState(null)
    const [upgradeOpen, setUpgradeOpen] = useState(false)
    const license = useList('/api/license/status')
    useEffect(() => { fetch('/api/config').then(r => r.ok ? r.json() : null).then(c => setMode(c?.mode || 'selfhosted')).catch(() => setMode('selfhosted')) }, [])

    // Back from Cashfree's payment page: confirm the subscription (cf_sub) or the
    // one-time payment (cf_order) with the server
    useEffect(() => {
        const orderId = searchParams.get('cf_order')
        const id = searchParams.get('cf_sub')
        if ((!id && !orderId) || !user) return
        const next = new URLSearchParams(searchParams); next.delete('cf_sub'); next.delete('cf_order')
        setSearchParams(next, { replace: true })
        if (orderId) {
            confirmCashfreeReturn({ orderId }).then(r => {
                const status = String(r.status || '').toUpperCase()
                const until = r.endsAt ? new Date(r.endsAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null
                if (r.ok && status === 'PAID') toast({ title: 'Payment received — thank you', message: until ? `Pro is on until ${until}.` : 'Pro is on.', type: 'success' })
                else if (r.ok && status === 'ACTIVE') toast({ title: 'Payment not finished', message: 'Cashfree has not received the payment yet. If money left your account, Pro turns on within a few minutes — reload this page to check.', type: 'info' })
                else toast({ title: 'Payment not completed', message: r.error || `Cashfree reports: ${status || 'unknown'}. Nothing was charged.`, type: 'error' })
                license.reload()
            })
            return
        }
        confirmCashfreeReturn(id).then(r => {
            const status = String(r.status || '').toUpperCase()
            if (r.ok && status === 'ACTIVE') toast({ title: 'Welcome to Pro', message: 'Your payment mandate is approved and Pro is on.', type: 'success' })
            else if (r.ok && (status === 'BANK_APPROVAL_PENDING' || status === 'INITIALIZED')) toast({ title: 'Waiting for approval', message: 'Pro turns on as soon as your bank or UPI app approves the mandate — usually within minutes. Reload this page to check.', type: 'info' })
            else toast({ title: 'Payment not completed', message: r.error || `Cashfree reports: ${status || 'unknown'}. Nothing was charged for Pro.`, type: 'error' })
            license.reload()
        })
    }, [user]) // eslint-disable-line react-hooks/exhaustive-deps

    const isSuperAdmin = user.role === 'superadmin'
    const canBackup = isSuperAdmin || ['PRO', 'ENTERPRISE'].includes(String(license.data?.planCode || '').toUpperCase())
    const tabs = [
        ...(isAdmin ? [['backups', 'Config backups', Database], ['licensing', mode === 'selfhosted' ? 'License' : 'Plan & limits', Key]] : []),
        ['security', 'Password', Shield]
    ]
    const asked = searchParams.get('tab')
    const tab = tabs.some(([k]) => k === asked) ? asked : isAdmin ? 'licensing' : 'security'
    // on a phone the tabs scroll sideways: keep the open one in view
    const tabsRef = useRef(null)
    useEffect(() => { const t = tabsRef.current, e = t?.querySelector('[aria-selected=true]'); if (e) t.scrollLeft = e.offsetLeft - t.offsetLeft - 24 }, [tab])

    return (
        <div className="max-w-5xl mx-auto">
            <PageHeader icon={SlidersHorizontal} eyebrow="Workspace" title={isSuperAdmin ? 'Platform settings' : isAdmin ? 'Workspace settings' : 'Settings'}
                description={isSuperAdmin ? 'Config backups, the license and your password — workspaces and server health are in the Admin Console.' : isAdmin ? 'Backups of your cluster records, your plan and your password.' : 'Your password. Plan and backups are managed by the workspace admins.'} />
            <div ref={tabsRef} role="tablist" aria-label="Settings" className="mb-6 flex gap-1 w-fit max-w-full overflow-x-auto rounded-2xl border border-white/10 bg-black/25 p-1">
                {tabs.map(([k, label, Icon]) => (
                    <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setSearchParams({ tab: k }, { replace: true })}
                        className={`flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition ${tab === k ? 'bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.08)]' : 'text-slate-400 hover:text-white'}`}>
                        <Icon className="w-4 h-4" />{label}{k === 'backups' && license.data && !canBackup && <Lock className="w-3 h-3 text-amber-400" aria-label="Pro" />}</button>
                ))}
            </div>
            <div role="tabpanel">
                {/* the plan decides whether backups are open: not known yet → PlanPanel shows loading / the error */}
                {tab === 'backups' && (license.data || isSuperAdmin ? <ConfigBackups allowed={canBackup} /> : <PlanPanel mode={mode} license={license} />)}
                {tab === 'licensing' && <PlanPanel mode={mode} license={license} isSuperAdmin={isSuperAdmin} onUpgrade={() => setUpgradeOpen(true)} />}
                {tab === 'security' && <PasswordPanel user={user} />}
            </div>
            {upgradeOpen && <UpgradeDialog onClose={() => setUpgradeOpen(false)} onUpgraded={() => { toast({ title: 'Pro is on', message: 'Test upgrade (CASHFREE_MOCK).', type: 'success' }); license.reload() }} />}
        </div>
    )
}
