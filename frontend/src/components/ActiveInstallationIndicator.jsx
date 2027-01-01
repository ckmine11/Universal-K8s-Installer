import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useInstallationTracker } from '../context/InstallationTrackerContext'
import { X, ChevronUp, ChevronDown, Loader2, CheckCircle2, XCircle, MinusCircle } from 'lucide-react'
import { jobTitle } from './install/job'

const ICON = {
    completed: <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />,
    failed: <XCircle className="w-4 h-4 shrink-0 text-red-400" />,
    cancelled: <MinusCircle className="w-4 h-4 shrink-0 text-amber-400" />,
    running: <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-400" />
}

// The jobs that run (or just ended), from any page: a small pill that opens a
// list. It stays under dialogs, and leaves out the job you are looking at.
export default function ActiveInstallationIndicator() {
    const navigate = useNavigate()
    const { pathname } = useLocation()
    const { activeInstallations, removeInstallation } = useInstallationTracker()
    const [open, setOpen] = useState(false)

    const here = pathname.match(/\/(?:dashboard|installation)\/([^/]+)/)?.[1]
    const jobs = activeInstallations.filter(i => i.id !== here)
    if (!jobs.length) return null

    const running = jobs.filter(i => i.status === 'running')
    const failed = jobs.filter(i => i.status === 'failed')
    const text = running.length === 1 ? `${jobTitle(running[0].mode, 'running')} · ${Math.round(running[0].progress || 0)}%`
        : running.length ? `${running.length} jobs running`
            : failed.length ? `${failed.length} job${failed.length > 1 ? 's' : ''} stopped` : `${jobs.length} job${jobs.length > 1 ? 's' : ''} ended`

    return (
        <div className="fixed bottom-24 right-4 lg:bottom-6 lg:right-6 z-40 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2">
            {open && (
                <ul aria-label="Jobs" className="kz-card max-h-[50vh] w-[min(340px,calc(100vw-2rem))] divide-y divide-white/[0.07] overflow-y-auto !p-0 shadow-2xl">
                    {jobs.map(j => (
                        <li key={j.id} className="flex items-center gap-1 pr-2">
                            <button type="button" onClick={() => { setOpen(false); navigate(`/dashboard/${j.id}`) }} className="flex min-w-0 flex-1 items-center gap-3 p-3.5 text-left hover:bg-white/[0.04]">
                                {ICON[j.status] || ICON.running}
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-semibold text-white">{j.clusterName || 'Cluster'}</span>
                                    <span className="block truncate text-xs text-slate-400">{jobTitle(j.mode, j.status)}{j.status === 'running' ? ` · ${Math.round(j.progress || 0)}%` : ''}</span>
                                </span>
                            </button>
                            {j.status !== 'running' && <button type="button" onClick={() => removeInstallation(j.id)} aria-label={`Remove ${j.clusterName || 'this job'} from the list`} className="rounded-lg p-2 text-slate-500 hover:bg-white/10 hover:text-white"><X className="w-3.5 h-3.5" /></button>}
                        </li>
                    ))}
                </ul>
            )}
            <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="kz-card flex max-w-full items-center gap-2.5 !rounded-full px-4 py-2.5 text-sm font-semibold text-white shadow-xl">
                {ICON[running.length ? 'running' : failed.length ? 'failed' : jobs[0].status]}
                <span className="truncate">{text}</span>
                {open ? <ChevronDown className="w-4 h-4 shrink-0 text-slate-500" /> : <ChevronUp className="w-4 h-4 shrink-0 text-slate-500" />}
            </button>
        </div>
    )
}
