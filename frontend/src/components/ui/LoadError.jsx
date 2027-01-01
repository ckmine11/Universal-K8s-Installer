import { AlertTriangle, RefreshCw } from 'lucide-react'

// Something could not be loaded: what, why, and a way to try again.
export default function LoadError({ what = 'Could not load this', error, onRetry, busy = false, className = '' }) {
    return (
        <div role="alert" className={`flex flex-wrap items-center gap-3 rounded-xl border border-red-400/25 bg-red-500/[0.06] p-3 text-xs text-red-200 ${className}`}>
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="flex-1 min-w-[180px] break-words">{what}{error ? `: ${error}` : ''}</span>
            {onRetry && <button type="button" onClick={() => onRetry()} disabled={busy} className="kz-btn-ghost !py-1.5 !text-xs"><RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> Try again</button>}
        </div>
    )
}
