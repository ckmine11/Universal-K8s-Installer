import { useState } from 'react'
import { Check, Search } from 'lucide-react'

// Pick namespaces by clicking them; a search field when there are many.
export default function NamespacePicker({ options = [], value = [], onChange, label = 'Namespaces', empty = 'No namespaces.' }) {
    const [q, setQ] = useState('')
    const shown = options.filter(n => n.includes(q.trim().toLowerCase()))
    const toggle = (n) => onChange(value.includes(n) ? value.filter(x => x !== n) : [...value, n])
    if (!options.length) return <p className="text-xs text-slate-500">{empty}</p>
    return (
        <div>
            {options.length > 12 && (
                <div className="relative mb-2"><Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input className="kz-input !py-1.5 !pl-8 !text-xs" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a namespace" aria-label={`Find in ${label}`} /></div>
            )}
            <div role="group" aria-label={label} className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {shown.map(n => {
                    const on = value.includes(n)
                    return <button key={n} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(n)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${on ? 'border-blue-400/40 bg-blue-500/20 text-white' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>{on && <Check className="w-3 h-3" />}{n}</button>
                })}
                {!shown.length && <p className="text-xs text-slate-500">None matches.</p>}
            </div>
        </div>
    )
}
