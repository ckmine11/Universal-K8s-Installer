// The "bay" look of the cluster tabs (after the Overview's node bay): a bay surface with a header,
// capacity-style numbers along the top and a dashed slot per item (a release, an app, a certificate,
// an image, an add-on …) with its state and chips. Clicking a slot hands the item to the tab, which
// shows it in its detailed list below (scrollToItem). Filters: All / Needs a look / search.
import { useState } from 'react'
import { Search, CheckCircle2, AlertTriangle, AlertOctagon, Loader2, CircleDashed, MinusCircle } from 'lucide-react'
import CountUp from './CountUp'

// state → look (status colours keep their meaning on every tab)
export const STATE_LOOK = {
    ok: { icon: CheckCircle2, box: 'bg-emerald-500/10 text-emerald-300', chip: 'text-emerald-200 bg-emerald-500/10 border-emerald-400/25', dot: 'bg-emerald-400' },
    warn: { icon: AlertTriangle, box: 'bg-amber-500/15 text-amber-300', chip: 'text-amber-200 bg-amber-500/15 border-amber-400/30', dot: 'bg-amber-400' },
    bad: { icon: AlertOctagon, box: 'bg-red-500/15 text-red-300', chip: 'text-red-200 bg-red-500/15 border-red-400/30', dot: 'bg-red-500' },
    busy: { icon: Loader2, box: 'bg-blue-500/15 text-blue-300', chip: 'text-blue-200 bg-blue-500/15 border-blue-400/30', dot: 'bg-blue-400', spin: true },
    off: { icon: MinusCircle, box: 'bg-white/5 text-slate-500', chip: 'text-slate-300 bg-white/5 border-white/10', dot: 'bg-slate-500' },
    unknown: { icon: CircleDashed, box: 'bg-white/5 text-slate-400', chip: 'text-slate-300 bg-white/5 border-white/10', dot: 'bg-slate-500' }
}
const CHIP_TONE = {
    red: 'text-red-200 bg-red-500/15 border-red-400/30', orange: 'text-orange-200 bg-orange-500/15 border-orange-400/30',
    amber: 'text-amber-200 bg-amber-500/15 border-amber-400/30', green: 'text-emerald-200 bg-emerald-500/10 border-emerald-400/25',
    blue: 'text-blue-200 bg-blue-500/15 border-blue-400/30', violet: 'text-fuchsia-200 bg-fuchsia-500/10 border-fuchsia-400/30',
    sky: 'text-sky-200 bg-sky-500/10 border-sky-400/25', plain: 'text-slate-300 bg-white/5 border-white/10'
}
export const Chip = ({ tone = 'plain', icon: Icon, children, title }) => (
    <span title={title} className={`inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md border ${CHIP_TONE[tone] || CHIP_TONE.plain}`}>{Icon && <Icon className="w-2.5 h-2.5" />}{children}</span>
)

/** A tab's header on the bay surface: hex icon, title, one line, status LEDs, actions */
export function BayHeader({ icon: Icon, title, subtitle, status, statusLabel, children }) {
    const led = status === 'bad' ? 'bg-red-500' : status === 'warn' ? 'bg-amber-400' : status === 'ok' ? 'bg-emerald-400' : null
    return (
        <div className="flex flex-wrap items-center gap-3">
            <span className="kz-hex w-9 h-9 flex items-center justify-center bg-gradient-to-br from-blue-500/30 to-violet-500/20 text-blue-200 shrink-0"><Icon className="w-4 h-4" /></span>
            <div className="flex-1 min-w-[12rem]">
                <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-white">{title}</h3>
                    {led && (
                        <span className="flex items-center gap-1" aria-label={statusLabel}>
                            {[0, 1, 2].map(i => <span key={i} className={`w-1.5 h-1.5 rounded-full ${led} ${i === 0 ? 'kz-led' : 'opacity-50'}`} />)}
                            {statusLabel && <span className={`ml-0.5 text-[10px] font-bold ${status === 'bad' ? 'text-red-300' : status === 'warn' ? 'text-amber-300' : 'text-emerald-300'}`}>{statusLabel}</span>}
                        </span>
                    )}
                </div>
                {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
            </div>
            {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
        </div>
    )
}

/**
 * Numbers along the top, as the bay's capacity: [{ label, value, total?, pct?, tone?: 'ok'|'warn'|'bad', hint?, onClick? }]
 * pct draws a bar (good when high for tone 'ok'; the tone colours it).
 */
export function BayStats({ items }) {
    const bar = { ok: 'bg-emerald-400', warn: 'bg-amber-400', bad: 'bg-red-500', blue: 'bg-blue-400' }
    const badge = { ok: 'bg-emerald-500/15 text-emerald-200', warn: 'bg-amber-500/15 text-amber-200', bad: 'bg-red-500/15 text-red-200', blue: 'bg-blue-500/15 text-blue-200' }
    return (
        <div className="grid grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3 rounded-xl border border-white/[0.06] bg-black/10 p-3">
            {items.map(s => {
                const Tag = s.onClick ? 'button' : 'div'
                return (
                    <Tag key={s.label} onClick={s.onClick} className={`min-w-0 text-left ${s.onClick ? 'rounded-lg -m-1 p-1 hover:bg-white/[0.04]' : ''} ${s.active ? 'ring-1 ring-blue-400/50 bg-blue-500/[0.06]' : ''}`}>
                        <div className="flex items-baseline gap-1.5 mb-1.5 min-w-0">
                            {s.pct != null && <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md ${badge[s.tone] || 'bg-white/[0.06] text-slate-200'}`}><CountUp value={Math.round(s.pct)} />%</span>}
                            <span className={`text-lg font-black truncate ${s.tone === 'bad' ? 'text-red-300' : s.tone === 'warn' ? 'text-amber-200' : 'text-white'}`}><CountUp value={s.value} /></span>
                            {s.total != null && <span className="text-[11px] text-slate-500 truncate">/ {s.total}</span>}
                        </div>
                        {s.pct != null && <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden mb-1"><span className={`kz-bar block h-full rounded-full ${bar[s.tone] || 'bg-slate-400'}`} style={{ width: `${Math.min(100, Math.max(0, s.pct))}%`, transition: 'width .8s' }} /></div>}
                        <p className="text-[10px] text-slate-500 uppercase tracking-wider truncate" title={s.hint}>{s.label}</p>
                    </Tag>
                )
            })}
        </div>
    )
}

/** One slot: { id, title, sub, state, stateLabel, chips: [{ label, tone, icon }], wide } */
export function BaySlot({ item, picked, onPick, index = 0 }) {
    const look = STATE_LOOK[item.state] || STATE_LOOK.unknown
    const Icon = item.icon || look.icon
    return (
        <button onClick={() => onPick?.(item)} aria-pressed={picked} style={{ '--i': index }} aria-label={`${item.title}${item.stateLabel ? `: ${item.stateLabel}` : ''}`}
            className={`kz-slot text-left rounded-xl p-2.5 min-h-[5.25rem] flex flex-col justify-between gap-2 transition ${item.wide ? 'col-span-2' : ''} ${picked ? 'kz-slot-on' : ''} ${item.state === 'off' ? 'opacity-60 hover:opacity-100' : ''}`}>
            <div className="flex items-start gap-2 min-w-0">
                <span className={`shrink-0 w-6 h-6 rounded-lg flex items-center justify-center ${look.box}`}><Icon className={`w-3.5 h-3.5 ${look.spin && !item.icon ? 'animate-spin [animation-duration:2.5s]' : ''}`} /></span>
                <div className="min-w-0">
                    <p className="text-xs font-bold text-white line-clamp-2 [overflow-wrap:anywhere] leading-snug" title={item.title}>{item.title}</p>
                    {item.sub && <p className="text-[10px] text-slate-500 truncate" title={item.sub}>{item.sub}</p>}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
                {item.stateLabel && <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border ${look.chip}`}>{item.stateLabel}</span>}
                {(item.chips || []).filter(Boolean).map((c, i) => <Chip key={i} tone={c.tone} icon={c.icon} title={c.title}>{c.label}</Chip>)}
            </div>
        </button>
    )
}

const NEEDS = new Set(['bad', 'warn', 'busy'])
/**
 * The slot grid with its filter row. items: BaySlot items; picked: id; onPick(item).
 * extraFilters: [[key, label, item => bool]] after All / Needs a look.
 */
export function SlotBoard({ items, picked, onPick, extraFilters = [], placeholder = 'Find', empty = 'Nothing here yet.', legend = true, maxHeight = '26rem' }) {
    const [filter, setFilter] = useState('all')
    const [q, setQ] = useState('')
    const filters = [['all', 'All', () => true], ['needs', 'Needs a look', (i) => NEEDS.has(i.state)], ...extraFilters]
    const test = filters.find(f => f[0] === filter)?.[2] || (() => true)
    const words = q.trim().toLowerCase()
    const shown = items.filter(test).filter(i => !words || `${i.title} ${i.sub || ''} ${i.search || ''}`.toLowerCase().includes(words))
    const counts = { bad: 0, warn: 0, ok: 0, busy: 0 }
    for (const i of items) if (i.state in counts) counts[i.state]++
    return (
        <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
                {filters.map(([k, l, f]) => (
                    <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${filter === k ? 'border-blue-400/40 bg-blue-500/15 text-white' : 'border-white/10 text-slate-400 hover:text-white'}`}>{l} <span className="opacity-60">{items.filter(f).length}</span></button>
                ))}
                <label className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 flex-1 min-w-[8rem] max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-500" />
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="!bg-transparent !border-0 !shadow-none !p-0 text-[11px] text-white placeholder:text-slate-500 outline-none w-full" />
                </label>
                {legend && (
                    <span className="ml-auto hidden md:flex flex-wrap gap-2.5 text-[10px] text-slate-400">
                        {[['ok', 'Fine'], ['busy', 'Working'], ['warn', 'Watch'], ['bad', 'Broken']].filter(([k]) => counts[k]).map(([k, l]) => <span key={k} className="flex items-center gap-1"><span className={`w-2 h-2 rounded-full ${STATE_LOOK[k].dot}`} />{l} {counts[k]}</span>)}
                    </span>
                )}
            </div>
            <div className="kz-bay-floor rounded-xl p-2 overflow-y-auto" style={{ maxHeight }}>
                {shown.length ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2">
                        {shown.map((i, n) => <BaySlot key={i.id} item={i} picked={picked === i.id} onPick={onPick} index={n} />)}
                    </div>
                ) : <p className="py-8 text-center text-xs text-slate-500">{items.length ? 'Nothing matches the filter.' : empty}</p>}
            </div>
            <div className="kz-bay-rail h-2 rounded-full" aria-hidden="true" />
            <p className="text-[10px] text-slate-500">How to use: each slot is one item — green fine, blue working, amber watch it, red broken. <b className="text-slate-400">Needs a look</b> keeps the amber, red and working ones; <b className="text-slate-400">click a slot</b> to jump to it in the list below, where its details and actions are.</p>
        </div>
    )
}

/** Bring an item's row in the tab's list into view and flash it (the slot was clicked) */
export function scrollToItem(domId) {
    const el = document.getElementById(domId)
    if (!el) return false
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.remove('kz-flash'); void el.offsetWidth; el.classList.add('kz-flash')
    setTimeout(() => el.classList.remove('kz-flash'), 1800)
    return true
}
// every other character escaped by its code, so "my.app" and "my_app" get different ids
export const domId = (...parts) => `kz-item-${parts.join('-').replace(/[^a-zA-Z0-9-]/g, c => `_${c.codePointAt(0).toString(16)}_`)}`
