import { useState, useCallback, useRef, useEffect, useId } from 'react'
import { createPortal } from 'react-dom'
import { X, AlertTriangle, HelpCircle } from 'lucide-react'
import useBackdropClose from './useBackdropClose'

// A dialog over the page: Escape, a click beside it and the X close it (not while
// `busy`; keepOpen: only the X does, e.g. a half-filled form), the keyboard starts inside it and returns to where it was.
export default function Dialog({ title, subtitle, icon: Icon, tone = 'plain', width = 'max-w-lg', busy = false, keepOpen = null, layer = 'z-[60]', onClose, footer, children }) {
    const id = useId(), box = useRef(null)
    const backdrop = useBackdropClose(onClose, { keepOpen: () => busy || !!keepOpen?.() })
    useEffect(() => {
        const back = document.activeElement
        if (!box.current?.contains(back)) box.current?.focus()
        return () => back?.focus?.()
    }, [])
    const edge = { danger: 'border-red-500/30', warn: 'border-amber-500/30', plain: 'border-white/10' }[tone]
    const ink = { danger: 'text-red-300', warn: 'text-amber-300', plain: 'text-blue-300' }[tone]
    return createPortal(
        <div className={`fixed inset-0 ${layer} flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm`} {...backdrop}>
            <div ref={box} tabIndex={-1} style={{ outline: 'none' }} role="dialog" aria-modal="true" aria-labelledby={id} className={`glass border ${edge} rounded-2xl w-full ${width} max-h-[92vh] flex flex-col shadow-2xl outline-none`}>
                <div className="flex items-start gap-3 p-5 pb-3">
                    {Icon && <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${ink}`} />}
                    <div className="flex-1 min-w-0">
                        <h2 id={id} className="text-base font-black text-white break-words">{title}</h2>
                        {subtitle && <p className="text-[11px] text-slate-400 break-all">{subtitle}</p>}
                    </div>
                    <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="text-slate-400 hover:text-white disabled:opacity-40"><X className="w-5 h-5" /></button>
                </div>
                <div className="px-5 pb-4 overflow-y-auto text-sm text-slate-300 space-y-3">{children}</div>
                {footer && <div className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-white/[0.07]">{footer}</div>}
            </div>
        </div>, document.body)
}

/**
 * Asks before something is done, in place of the browser's confirm() / prompt():
 *   const [ask, question] = useAsk()          // render {question} once
 *   const a = await ask({ title, text, confirm: 'Delete', danger: true })   // null = cancelled
 * choices: [{ value, label, hint, danger }] → a.choice; reason: { label, placeholder } → a.reason (required)
 */
export function useAsk() {
    const [q, setQ] = useState(null)
    const open = useRef(null)
    useEffect(() => () => open.current?.(null), [])
    const ask = useCallback((o) => new Promise(resolve => {
        open.current?.(null)
        open.current = resolve
        setQ({ ...o, key: Math.random() })
    }), [])
    const done = (v) => { const r = open.current; open.current = null; setQ(null); r?.(v) }
    return [ask, q && <Question key={q.key} q={q} onDone={done} />]
}

function Question({ q, onDone }) {
    const [choice, setChoice] = useState(q.choices?.[0]?.value ?? null)
    const [reason, setReason] = useState('')
    const picked = q.choices?.find(c => c.value === choice)
    const danger = picked ? !!picked.danger : !!q.danger
    const ok = !q.reason || reason.trim().length >= 3
    const submit = () => ok && onDone({ choice, reason: reason.trim() })
    return (
        <Dialog title={q.title} icon={danger ? AlertTriangle : q.icon || HelpCircle} tone={danger ? 'danger' : 'plain'} width="max-w-md" layer="z-[75]" onClose={() => onDone(null)}
            footer={<>
                <button type="button" onClick={() => onDone(null)} className="kz-btn-ghost !py-2 !text-xs">Cancel</button>
                <button type="button" onClick={submit} disabled={!ok} className={danger ? 'inline-flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-50' : 'kz-btn-primary !py-2 !text-xs'}>{picked?.confirm || q.confirm || 'Continue'}</button>
            </>}>
            {q.text && <p className="text-xs leading-relaxed whitespace-pre-line break-words">{q.text}</p>}
            {q.choices && (
                <div role="radiogroup" aria-label={q.title} className="space-y-2">{q.choices.map(c => (
                    <label key={String(c.value)} className={`flex gap-3 rounded-xl border p-3 cursor-pointer ${choice === c.value ? (c.danger ? 'border-red-500/40 bg-red-500/[0.05]' : 'border-blue-400/40 bg-blue-500/[0.06]') : 'border-white/10'}`}>
                        <input type="radio" name="ask" checked={choice === c.value} onChange={() => setChoice(c.value)} className="mt-0.5" />
                        <span className="text-xs"><span className="block font-bold text-white">{c.label}</span><span className="text-slate-400">{c.hint}</span></span>
                    </label>
                ))}</div>
            )}
            {q.reason && (
                <label className="block text-xs text-slate-400 space-y-1">{q.reason.label || 'Why?'}
                    <input className="kz-input" value={reason} autoFocus maxLength={300} onChange={e => setReason(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submit() }} placeholder={q.reason.placeholder || ''} />
                </label>
            )}
        </Dialog>
    )
}

/** The question for an admin when a change freeze stops something. */
export const freezeQuestion = (message) => ({
    title: 'Change freeze', text: message, confirm: 'Do it anyway',
    reason: { label: 'Override as admin — why?', placeholder: 'Goes into the audit trail' }
})
