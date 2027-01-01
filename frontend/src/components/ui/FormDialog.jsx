import { useState, useCallback, useRef, useId } from 'react'
import { Loader2, AlertTriangle } from 'lucide-react'
import Dialog from './Dialog'

/** A labelled field: <Field label="Name" hint="…">{(id) => <input id={id} />}</Field> */
export function Field({ label, hint, wide, children }) {
    const id = useId()
    return (
        <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
            <label htmlFor={id} className="kz-label">{label}</label>
            {children(id)}
            {hint && <p className="mt-1 text-[11px] text-slate-500 leading-relaxed">{hint}</p>}
        </div>
    )
}

/**
 * A form in a dialog. submit(form) saves; an error it throws is shown in the
 * dialog and nothing typed is lost; returning false keeps it open.
 */
export default function FormDialog({ title, subtitle, icon, initial, ready = () => true, submit, label = 'Save', onClose, children }) {
    const [f, setF] = useState(initial)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const id = useId()
    const start = useRef(JSON.stringify(initial))
    const set = useCallback((patch) => setF(x => ({ ...x, ...(typeof patch === 'function' ? patch(x) : patch) })), [])
    const go = async (e) => {
        e.preventDefault()
        if (busy || !ready(f)) return
        setBusy(true); setError('')
        try { if (await submit(f) !== false) return onClose() } catch (err) { setError(err.message) }
        setBusy(false)
    }
    return (
        <Dialog title={title} subtitle={subtitle} icon={icon} width="max-w-2xl" busy={busy} keepOpen={() => JSON.stringify(f) !== start.current} onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} disabled={busy} className="kz-btn-ghost !py-2 !text-xs">Cancel</button>
                <button type="submit" form={id} disabled={busy || !ready(f)} className="kz-btn-primary !py-2 !text-xs">{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{label}</button>
            </>}>
            <form id={id} onSubmit={go} aria-label={title} className="grid sm:grid-cols-2 gap-x-4 gap-y-3.5 pt-1">{children(f, set)}</form>
            {error && <p role="alert" className="flex items-start gap-1.5 rounded-xl border border-red-400/25 bg-red-500/[0.06] p-3 text-xs text-red-200"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</p>}
        </Dialog>
    )
}
