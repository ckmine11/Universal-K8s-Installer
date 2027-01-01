// Security page, beyond the reports: live scan progress, the trend, Trivy's compliance reports,
// the vulnerable-image policy (Kyverno) and the weekly report.
import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Radar, ChevronDown, ChevronRight, TrendingDown, TrendingUp, Minus, ClipboardCheck, Download, ShieldBan, Mail, Send, CheckCircle2, XCircle, AlertTriangle, Table2, LineChart } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { featureUsable, featureIncluded, featuresKnown, useFeatures } from '../../config/features'
import ProLock from '../ui/ProLock'

const dur = (s) => s == null ? '—' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`
const getJson = async (url, opts) => {
    const res = await apiFetch(url, opts)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(d.error || `Request failed (${res.status})`), { data: d })
    return d
}
const STATE = {
    scanning: ['Scanning', 'text-blue-200 border-blue-400/30 bg-blue-500/10'],
    queued: ['Queued', 'text-slate-200 border-white/15 bg-white/5'],
    failed: ['Failed', 'text-red-200 border-red-400/30 bg-red-500/10']
}

// "How to use": numbered steps in the panel itself (open until closed, remembered per panel)
export function HowTo({ id, steps }) {
    const key = `kz-howto-${id}`
    const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) !== 'closed' } catch { return true } })
    const toggle = () => setOpen(o => { try { localStorage.setItem(key, o ? 'closed' : 'open') } catch { /* private mode */ } return !o })
    return (
        <div className="rounded-lg border border-blue-400/20 bg-blue-500/[0.04] text-xs">
            <button onClick={toggle} className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-left text-blue-200" aria-expanded={open}>
                {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}<span className="font-semibold">How to use</span>
            </button>
            {open && <ol className="list-decimal space-y-1 px-2.5 pb-2.5 pl-7 text-slate-300 leading-relaxed">{steps.map((x, i) => <li key={i}>{x}</li>)}</ol>}
        </div>
    )
}

// ── Live scan progress ────────────────────────────────────────────────────────
export function ScanProgress({ clusterId, watch, canInstall, onRescan }) {
    const [rs, setRs] = useState({})
    const rescanNs = async (ns) => {
        setRs(m => ({ ...m, [ns]: { busy: true } }))
        try { await getJson(`/api/clusters/${clusterId}/security/rescan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ namespace: ns }) }); setRs(m => ({ ...m, [ns]: { ok: true } })); onRescan?.(); load() }
        catch (e) { setRs(m => ({ ...m, [ns]: { error: e.message } })) }
    }
    const [p, setP] = useState(null)
    const [err, setErr] = useState(null)
    const [open, setOpen] = useState(true)
    const [showWaiting, setShowWaiting] = useState(false)
    const busy = useRef(false)
    const load = useCallback(async () => {
        if (busy.current) return
        busy.current = true
        try { setP(await getJson(`/api/clusters/${clusterId}/security/progress`)); setErr(null) } catch (e) { setErr(e.message) } finally { busy.current = false }
    }, [clusterId])
    // every 5 s while scans run (or right after Scan now), every minute otherwise; not while the tab is hidden
    const fast = !!(p?.active || watch)
    useEffect(() => {
        load()
        const t = setInterval(() => { if (!document.hidden) load() }, fast ? 5000 : 60000)
        return () => clearInterval(t)
    }, [load, fast])

    const c = p?.counts
    return (
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] text-xs">
            <button onClick={() => setOpen(o => !o)} className="w-full flex flex-wrap items-center gap-2 px-3 py-2.5 text-left" aria-expanded={open}>
                {open ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                <Radar className={`w-4 h-4 ${fast ? 'text-blue-300 animate-pulse' : 'text-slate-400'}`} />
                <span className="font-semibold text-white">Scan progress</span>
                {fast ? <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-200">● LIVE · every 5 s</span> : <span className="text-[11px] text-slate-500">idle · checked every minute</span>}
                {p && <span className="ml-auto text-slate-300">{p.scanned} of {p.total} workloads scanned ({p.percent}%)</span>}
            </button>
            {open && (
                <div className="px-3 pb-3 space-y-3">
                    <HowTo id="progress" steps={[
                        'Nothing to start: the Trivy Operator scans new and changed workloads by itself; this panel shows it happening.',
                        'The bar = workloads that have a report out of all running workloads. "Not scanned yet" lists the rest.',
                        'Each row is one scan: Scanning (running now), Queued (waiting for a free slot — raise "Scans at the same time" in the Trivy settings to go faster), Failed (the Why column says the reason).',
                        'Want everything again now? Use Scan now above — this panel switches to LIVE (every 5 seconds) and you watch each workload finish under "Finished in the last 3 hours".',
                        'Scans keep failing? Open the Trivy Operator add-on (logs) or run Test the network.'
                    ]} />
                    {err && <p className="flex items-center gap-1.5 text-red-300"><AlertTriangle className="w-3.5 h-3.5" />{err}</p>}
                    {!p && !err && <div className="flex justify-center py-3"><Loader2 className="w-4 h-4 animate-spin text-blue-400" /></div>}
                    {p && (<>
                        <div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100}>
                                <div className="h-full rounded-full bg-blue-400 transition-all duration-700" style={{ width: `${p.percent}%` }} />
                            </div>
                            <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {[['Scanning now', c.scanning, 'text-blue-200'], ['Queued', c.queued, 'text-white'], ['Not scanned yet', c.waiting, c.waiting ? 'text-amber-200' : 'text-white'], ['Failed', c.failed, c.failed ? 'text-red-300' : 'text-white']].map(([l, n, cls]) => (
                                    <div key={l} className="rounded-lg bg-black/20 px-2.5 py-2"><p className="text-slate-500">{l}</p><p className={`font-semibold ${cls}`}>{n}</p></div>
                                ))}
                            </div>
                        </div>

                        {p.jobs.length > 0 && (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left">
                                    <thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="py-1 pr-2">State</th><th className="pr-2">What</th><th className="pr-2">Workload</th><th className="pr-2">Node</th><th className="pr-2">Time</th><th>Why</th></tr></thead>
                                    <tbody className="text-slate-300">
                                        {p.jobs.map(j => (
                                            <tr key={j.pod} className="border-t border-white/5">
                                                <td className="py-1.5 pr-2"><span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${STATE[j.state]?.[1] || ''}`}>{j.state === 'scanning' && <Loader2 className="inline w-3 h-3 mr-1 animate-spin" />}{STATE[j.state]?.[0] || j.state}</span></td>
                                                <td className="pr-2 whitespace-nowrap">{j.type}</td>
                                                <td className="pr-2 font-mono text-[11px] break-all">{j.workload ? `${j.workload.namespace}/${j.workload.name}` : j.pod} {j.workload && <span className="text-slate-500">({j.workload.kind})</span>}</td>
                                                <td className="pr-2 whitespace-nowrap">{j.node || '—'}</td>
                                                <td className="pr-2 whitespace-nowrap">{dur(j.seconds)}</td>
                                                <td className="text-[11px] text-slate-400">{j.reason || (j.state === 'queued' ? 'waiting for a free scan slot' : '')}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        {!p.jobs.length && <p className="text-slate-400">{p.waitingCount ? `No scan is running. ${p.waitingCount} workload${p.waitingCount === 1 ? ' has' : 's have'} no report yet — the operator picks them up within minutes; if this stays, use Scan now.` : 'No scan is running — every running workload has a report. New or changed workloads are picked up within minutes.'}</p>}

                        {p.waitingCount > 0 && (
                            <div>
                                <button onClick={() => setShowWaiting(s => !s)} className="flex items-center gap-1 text-amber-200 hover:underline">{showWaiting ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}{p.waitingCount} not scanned yet</button>
                                {showWaiting && <div className="mt-1.5 space-y-1">{p.waiting.map(w => <div key={`${w.namespace}/${w.kind}/${w.name}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-black/20 px-2.5 py-1.5"><span className="font-mono text-[11px] text-slate-300">{w.namespace}/{w.name} <span className="text-slate-500">{w.kind}</span></span>{canInstall && !p.active && (rs[w.namespace]?.ok ? <span className="ml-auto text-[11px] text-emerald-300">scan started — watch it above</span> : <button onClick={() => rescanNs(w.namespace)} disabled={rs[w.namespace]?.busy} className="ml-auto kz-btn-ghost !py-0.5 !text-[11px]">{rs[w.namespace]?.busy ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Scan this namespace</button>)}{rs[w.namespace]?.error && <span className="w-full text-[11px] text-red-300">{rs[w.namespace].error}</span>}</div>)}<p className="text-[11px] text-slate-500">The Trivy Operator does not retry a scan that failed or was skipped. Scan this namespace makes it try again; if the workload then shows Failed, the Why column says the reason.</p>{p.waitingCount > p.waiting.length && <span className="text-slate-500">…and {p.waitingCount - p.waiting.length} more</span>}</div>}
                            </div>
                        )}

                        {p.errors?.length > 0 && (
                            <div className="rounded-lg border border-red-400/25 bg-red-500/[0.05] p-2.5">
                                <p className="mb-1 flex items-center gap-1.5 font-semibold text-red-200"><AlertTriangle className="w-3.5 h-3.5" />Scan errors in the last 3 hours</p>
                                <p className="mb-1.5 text-[11px] text-slate-400">The operator deletes a failed scan job at once and does not retry it — its error is kept here from the operator's log.</p>
                                <div className="space-y-1">
                                    {p.errors.map(e => (
                                        <div key={`${e.container}|${e.message}`} className="rounded bg-black/20 px-2 py-1.5">
                                            <p className="text-[11px] text-slate-200"><span className="font-mono text-red-200">{e.container || 'scan'}</span> · {e.count}× · last {e.at ? new Date(e.at).toLocaleTimeString() : '—'}</p>
                                            <p className="font-mono text-[11px] text-slate-400 break-all">{e.message}</p>
                                            {/permission denied/i.test(e.message) && <p className="mt-0.5 text-[11px] text-amber-200">Fix: Add-ons → Trivy Operator → Settings → Apply (KubeEZ now lets the scan read every file of the image), then Scan this namespace.</p>}
                                            {/TLS|tls:|x509|connection refused|timeout/i.test(e.message) && <p className="mt-0.5 text-[11px] text-amber-200">Fix: a network problem — run Test the network and apply its settings.</p>}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {p.recent.length > 0 && (
                            <div>
                                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Finished in the last 3 hours</p>
                                <div className="max-h-48 overflow-y-auto space-y-1">
                                    {p.recent.map(r => (
                                        <div key={`${r.namespace}/${r.kind}/${r.name}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-black/20 px-2.5 py-1.5">
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                                            <span className="font-mono text-[11px] text-slate-200">{r.namespace}/{r.name}</span>
                                            <span className="text-[11px] text-slate-500 truncate max-w-[280px]">{r.images.join(', ')}</span>
                                            <span className="ml-auto flex items-center gap-2 text-[11px]">
                                                <span className={r.critical ? 'text-red-300 font-semibold' : 'text-slate-400'}>{r.critical} critical</span>
                                                <span className={r.high ? 'text-orange-200' : 'text-slate-400'}>{r.high} high</span>
                                                <span className="text-slate-500">{dur(r.seconds)} ago</span>
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                        <p className="text-[10px] text-slate-500">Read from the cluster {p.at ? new Date(p.at).toLocaleTimeString() : ''} · operator in {p.operator || '—'} · at most the configured number of scans run at once (Trivy settings → "Scans at the same time"); the rest wait in the queue.</p>
                    </>)}
                </div>
            )}
        </div>
    )
}

// ── Trend ────────────────────────────────────────────────────────────────────
// critical / high: validated pair on the dark surface (dataviz validate_palette: CVD ΔE 26.7)
const SERIES = [['critical', 'Critical', '#ef4444'], ['high', 'High', '#3b82f6']]

function Delta({ label, d }) {
    if (!d) return <span className="rounded-lg bg-black/20 px-2.5 py-1.5 text-[11px] text-slate-500">{label}: not enough history yet</span>
    const Icon = d.critical < 0 ? TrendingDown : d.critical > 0 ? TrendingUp : Minus
    const cls = d.critical < 0 ? 'text-emerald-300' : d.critical > 0 ? 'text-red-300' : 'text-slate-300'
    const sign = (n) => n > 0 ? `+${n}` : n
    return <span className="flex items-center gap-1.5 rounded-lg bg-black/20 px-2.5 py-1.5 text-[11px] text-slate-300"><Icon className={`w-3.5 h-3.5 ${cls}`} />{label}: critical <b className={cls}>{sign(d.critical)}</b>, high <b className="text-slate-200">{sign(d.high)}</b>, with a fix {sign(d.fixable)}</span>
}

export function SecurityTrend({ clusterId }) {
    const [days, setDays] = useState(90)
    const [t, setT] = useState(null)
    const [err, setErr] = useState(null)
    const [hover, setHover] = useState(null)
    const [table, setTable] = useState(false)
    useEffect(() => { getJson(`/api/clusters/${clusterId}/security/trend?days=${days}`).then(setT, e => setErr(e.message)) }, [clusterId, days])
    const pts = t?.points || []
    const W = 640, H = 180, P = { l: 34, r: 70, t: 10, b: 22 }
    const max = Math.max(1, ...pts.flatMap(p => SERIES.map(([k]) => p[k] || 0)))
    const x = (i) => P.l + (pts.length < 2 ? 0 : i * (W - P.l - P.r) / (pts.length - 1))
    const y = (v) => P.t + (H - P.t - P.b) * (1 - v / max)
    const ticks = [0, Math.round(max / 2), max]
    const onMove = (e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const px = (e.clientX - r.left) / r.width * W
        let best = 0; pts.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i })
        setHover(best)
    }
    const h = hover != null ? pts[hover] : null
    return (
        <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <LineChart className="w-5 h-5 text-blue-300" />
                <div className="flex-1 min-w-[200px]"><h3 className="text-base font-semibold text-white">Trend</h3><p className="text-xs text-slate-400">Critical and high CVEs on this cluster, one point a day — are they going down?</p></div>
                <div className="flex rounded-lg border border-white/10 p-0.5 text-[11px]">
                    {[30, 90, 365].map(d => <button key={d} onClick={() => setDays(d)} className={`rounded-md px-2 py-1 ${days === d ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'}`}>{d} days</button>)}
                </div>
                <button onClick={() => setTable(s => !s)} className="kz-btn-ghost !py-1 !text-[11px]" aria-pressed={table}><Table2 className="w-3.5 h-3.5" /> {table ? 'Chart' : 'Table'}</button>
            </div>
            <HowTo id="trend" steps={[
                'Nothing to set up: KubeEZ saves one point a day for this cluster (every hour and whenever this page is read).',
                'Choose 30, 90 or 365 days; hover the chart for one day\'s numbers, or click Table for every day.',
                'Last 7 / 30 days: green = fewer critical CVEs than before (your fixes work), red = more (new vulnerable images or new CVEs published).',
                'Going up? Open Fix first above, update those images, then Scan now — tomorrow\'s point shows the drop.'
            ]} />
            {err && <p className="text-xs text-red-300">{err}</p>}
            {t && <div className="flex flex-wrap gap-2"><Delta label="Last 7 days" d={t.week} /><Delta label="Last 30 days" d={t.month} /></div>}
            {t && pts.length < 2 && <p className="text-xs text-slate-400">The trend builds up by itself: KubeEZ keeps one point a day (from the hourly check and every time this page is read). Come back tomorrow for the first line.</p>}
            {t && pts.length >= 2 && !table && (
                <div className="relative">
                    <div className="mb-1 flex gap-3 text-[11px] text-slate-300">{SERIES.map(([k, l, col]) => <span key={k} className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 rounded" style={{ background: col }} />{l}</span>)}</div>
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Critical and high CVEs per day" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
                        {ticks.map(v => <g key={v}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-white/10" /><text x={P.l - 6} y={y(v) + 3} textAnchor="end" className="fill-slate-500" fontSize="10">{v}</text></g>)}
                        <text x={P.l} y={H - 6} className="fill-slate-500" fontSize="10">{pts[0].d}</text>
                        <text x={W - P.r} y={H - 6} textAnchor="end" className="fill-slate-500" fontSize="10">{pts[pts.length - 1].d}</text>
                        {SERIES.map(([k, l, col]) => {
                            const last = pts[pts.length - 1]
                            return <g key={k}>
                                <polyline fill="none" stroke={col} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={pts.map((p, i) => `${x(i)},${y(p[k] || 0)}`).join(' ')} />
                                <text x={x(pts.length - 1) + 6} y={y(last[k] || 0) + 3} fontSize="10" className="fill-slate-300">{l} {last[k]}</text>
                            </g>
                        })}
                        {h && <g>
                            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="currentColor" className="text-white/30" />
                            {SERIES.map(([k, , col]) => <circle key={k} cx={x(hover)} cy={y(h[k] || 0)} r="4" fill={col} stroke="#0f172a" strokeWidth="2" />)}
                        </g>}
                    </svg>
                    {h && (
                        <div className="pointer-events-none absolute top-6 rounded-lg border border-white/10 bg-slate-900/95 px-2.5 py-1.5 text-[11px] text-slate-200 shadow-xl" style={{ left: `${Math.min(70, x(hover) / W * 100)}%` }}>
                            <p className="font-semibold text-white">{h.d}</p>
                            <p>Critical {h.critical} · High {h.high}</p>
                            <p className="text-slate-400">With a fix {h.fixable} of {h.cves} · images {h.images} · misconfigured {h.misconfig}</p>
                        </div>
                    )}
                </div>
            )}
            {t && pts.length >= 1 && table && (
                <div className="max-h-64 overflow-auto">
                    <table className="w-full text-left text-xs text-slate-300">
                        <thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr>{['Day', 'Critical', 'High', 'Medium', 'With a fix', 'Images', 'Misconfigured', 'Risky roles', 'Secrets'].map(hd => <th key={hd} className="py-1 pr-3">{hd}</th>)}</tr></thead>
                        <tbody>{[...pts].reverse().map(p => <tr key={p.d} className="border-t border-white/5">{[p.d, p.critical, p.high, p.medium, `${p.fixable} / ${p.cves}`, p.images, p.misconfig, p.rbac, p.secrets].map((v, i) => <td key={i} className="py-1 pr-3">{v}</td>)}</tr>)}</tbody>
                    </table>
                </div>
            )}
        </div>
    )
}

// ── Compliance (Trivy) ───────────────────────────────────────────────────────
const SEV = { CRITICAL: 'text-red-300', HIGH: 'text-orange-200', MEDIUM: 'text-amber-200', LOW: 'text-slate-300', UNKNOWN: 'text-slate-400' }
export function TrivyCompliance({ clusterId }) {
    useFeatures()
    const usable = featureUsable('securityCompliance')
    const [c, setC] = useState(null)
    const [err, setErr] = useState(null)
    const [loading, setLoading] = useState(false)
    const [open, setOpen] = useState(null)
    const [failedOnly, setFailedOnly] = useState(true)
    const load = useCallback(async (fresh) => {
        setLoading(true); setErr(null)
        try { setC(await getJson(`/api/clusters/${clusterId}/security/compliance${fresh ? '?fresh=1' : ''}`)) } catch (e) { setErr(e.message) } finally { setLoading(false) }
    }, [clusterId])
    useEffect(() => { if (usable) load() }, [usable, load])
    // CSV or PDF, read fresh from the cluster
    const file = async (format) => {
        const res = await apiFetch(`/api/clusters/${clusterId}/security/compliance?format=${format}`, { cache: 'no-store' })
        if (!res.ok) return setErr('Download failed')
        const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || `kubeez-compliance.${format}`
        const href = URL.createObjectURL(await res.blob())
        const a = document.createElement('a'); a.href = href; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(href), 5000)
    }
    if (featuresKnown() && !featureIncluded('securityCompliance')) return <ProLock feature="securityCompliance">Kubernetes compliance from the Trivy Operator: NSA / CISA hardening, Pod Security Standards (baseline and restricted) and CIS — a score per framework and every control that fails, with CSV export.</ProLock>
    if (!usable) return null
    return (
        <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-blue-300" />
                <div className="flex-1 min-w-[200px]"><h3 className="text-base font-semibold text-white">Kubernetes compliance</h3><p className="text-xs text-slate-400">The Trivy Operator checks the cluster against NSA / CISA hardening, the Pod Security Standards and CIS, every 6 hours. For audits with evidence (ISO, CERT-In, CIS with kube-bench) see the <Link to="/compliance" className="text-blue-300 hover:underline">Compliance page</Link>.</p></div>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-300"><input type="checkbox" checked={failedOnly} onChange={e => setFailedOnly(e.target.checked)} /> failing controls only</label>
                <button onClick={() => file('csv')} disabled={!c?.reports?.length} className="kz-btn-ghost !py-1 !text-[11px]"><Download className="w-3.5 h-3.5" /> CSV</button>
                <button onClick={() => file('pdf')} disabled={!c?.reports?.length} className="kz-btn-ghost !py-1 !text-[11px]"><Download className="w-3.5 h-3.5" /> PDF</button>
                <button onClick={() => load(true)} disabled={loading} className="kz-btn-ghost !py-1 !text-[11px]">{loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Read again'}</button>
            </div>
            <HowTo id="compliance" steps={[
                'Nothing to set up: the Trivy Operator writes these reports every 6 hours (first ones up to 6 hours after installing it).',
                'Each row is a framework with its score (green 90%+, amber 70%+, red below). Click it to see every control.',
                '"Failing controls only" hides what passes; untick it for the full list (for an auditor). CSV downloads all of it.',
                'To fix: a failing control names the rule (e.g. "Preventing privileged containers") — the workloads breaking it, with the fix, are in Misconfigurations and RBAC above. Change them, then Read again after the next run.'
            ]} />
            {err && <p className="text-xs text-red-300">{err}</p>}
            {loading && !c && <div className="flex justify-center py-4"><Loader2 className="w-4 h-4 animate-spin text-blue-400" /></div>}
            {c && !c.installed && <p className="text-xs text-slate-400">No compliance reports: the Trivy Operator is not installed, or too old. Install / update it under Add-ons → Security.</p>}
            {c?.installed && !c.reports.length && <p className="text-xs text-slate-400">No compliance reports yet — the operator writes them on its schedule (every 6 hours). If none appear after that, Repair the Trivy Operator add-on.</p>}
            <div className="space-y-2">
                {c?.reports?.map(r => {
                    const tone = r.score == null ? 'bg-slate-500' : r.score >= 90 ? 'bg-emerald-400' : r.score >= 70 ? 'bg-amber-400' : 'bg-red-400'
                    const controls = r.controls.filter(k => !failedOnly || k.failed > 0)
                    return (
                        <div key={r.name} className="rounded-xl border border-white/[0.07] bg-white/[0.02]">
                            <button onClick={() => setOpen(o => o === r.name ? null : r.name)} className="w-full flex flex-wrap items-center gap-3 px-3 py-2.5 text-left" aria-expanded={open === r.name}>
                                {open === r.name ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                                <span className="flex-1 min-w-[200px]"><span className="block text-sm font-semibold text-white">{r.title}</span><span className="block text-[11px] text-slate-400">{r.note}</span></span>
                                <span className="w-40"><span className="flex justify-between text-[11px] text-slate-300"><span>{r.score ?? '—'}%</span><span>{r.pass} pass · <span className={r.fail ? 'text-red-300' : ''}>{r.fail} fail</span></span></span><span className="mt-1 block h-1.5 rounded-full bg-white/10"><span className={`block h-full rounded-full ${tone}`} style={{ width: `${r.score ?? 0}%` }} /></span></span>
                            </button>
                            {open === r.name && (
                                <div className="px-3 pb-3">
                                    {!controls.length ? <p className="text-xs text-emerald-300">Every control passes.</p> : (
                                        <table className="w-full text-left text-xs">
                                            <thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="py-1 pr-2">Control</th><th className="pr-2">Name</th><th className="pr-2">Severity</th><th>Result</th></tr></thead>
                                            <tbody className="text-slate-300">{controls.map(k => (
                                                <tr key={k.id} className="border-t border-white/5"><td className="py-1 pr-2 font-mono">{k.id}</td><td className="pr-2">{k.name}</td><td className={`pr-2 ${SEV[k.severity]}`}>{k.severity.toLowerCase()}</td><td>{k.failed ? <span className="text-red-300">{k.failed} failing</span> : <span className="text-emerald-300">pass</span>}</td></tr>
                                            ))}</tbody>
                                        </table>
                                    )}
                                    <p className="mt-2 text-[11px] text-slate-500">Updated {r.updatedAt ? new Date(r.updatedAt).toLocaleString() : 'not yet'}{r.cron ? ` · schedule ${r.cron}` : ''}. The failing workloads are in the Misconfigurations and RBAC views above, with the fix for each.</p>
                                </div>
                            )}
                        </div>
                    )
                })}
            </div>
        </div>
    )
}

// ── Image policy + weekly report ─────────────────────────────────────────────
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export function SecurityAutomation({ clusterId, canInstall, limited }) {
    useFeatures()
    const [a, setA] = useState(null)
    const [pol, setPol] = useState(null)
    const [wk, setWk] = useState(null)
    const [busy, setBusy] = useState(null)
    const [msg, setMsg] = useState({})
    const [showList, setShowList] = useState(false)
    const take = (d) => { setA(d); setPol({ ...d.policy, allow: (d.policy.allow || []).join('\n') }); setWk(d.weekly) }
    useEffect(() => { getJson(`/api/clusters/${clusterId}/security/automation`).then(take, e => setMsg({ load: e.message })) }, [clusterId])
    const save = async (key, url, body, method = 'PUT') => {
        setBusy(key); setMsg(m => ({ ...m, [key]: null }))
        try {
            const d = await getJson(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            if (d.policy) take(d)
            if (key === 'send') getJson(`/api/clusters/${clusterId}/security/automation`).then(take, () => { })
            setMsg(m => ({ ...m, [key]: { ok: true, text: key === 'send' ? 'Sent to the alert channels (Workspace → Alerts).' : 'Saved.' } }))
        } catch (e) {
            if (e.data?.policy) take(e.data)
            setMsg(m => ({ ...m, [key]: { ok: false, text: e.message } }))
        } finally { setBusy(null) }
    }
    const may = canInstall && !limited
    const applied = a?.policy?.applied
    const polOk = featureUsable('cvePolicy'), wkOk = featureUsable('securityWeekly')
    const Msg = ({ k }) => msg[k] ? <p className={`text-[11px] ${msg[k].ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg[k].text}</p> : null
    return (
        <div className="grid gap-5 lg:grid-cols-2">
            {/* policy */}
            {featuresKnown() && !featureIncluded('cvePolicy') ? <ProLock feature="cvePolicy">Stop vulnerable images at the door: a Kyverno policy, kept up to date by KubeEZ, that reports or blocks deploying images with known critical (or high) vulnerabilities — what already runs keeps running.</ProLock> : (
                <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                    <div className="flex items-center gap-2"><ShieldBan className="w-5 h-5 text-blue-300" /><h3 className="text-base font-semibold text-white">Vulnerable image policy</h3></div>
                    <p className="text-slate-400">Kyverno checks every new Deployment, StatefulSet, DaemonSet and pod: an image Trivy found {pol?.severity === 'HIGH' ? 'critical or high' : 'critical'} vulnerabilities in is reported (Audit) or refused (Enforce). KubeEZ refreshes the list every hour from the scans. What already runs keeps running and restarting — only a <b>newly introduced</b> image is checked. Needs the Kyverno add-on; kube-system, kyverno and trivy-system are never checked. A brand-new image is checked once it has been scanned.</p>
                    <HowTo id="policy" steps={[
                        <>Install <b>Kyverno policies</b> first (Add-ons → Security).</>,
                        <>Choose Mode <b>Audit</b>, keep "Only when a fixed version exists" on, click <b>Save and apply</b>. The box below says how many images are listed — Show the images to see them.</>,
                        'Run in Audit for a few days: nothing is blocked, Kyverno only records who deployed a listed image (kubectl get policyreports -A).',
                        <>Ready? Switch to <b>Enforce</b>: a new deploy of a listed image is refused with a message telling the developer to use a fixed version. Running apps are not touched.</>,
                        'An image you must run anyway (accepted risk)? Put it in "Allowed anyway" and save. To turn everything off: Mode Off → Save (the policy is removed from the cluster).'
                    ]} />
                    {msg.load && <p className="text-red-300">{msg.load}</p>}
                    {pol && (<>
                        <div className="grid gap-2 sm:grid-cols-2">
                            <label className="space-y-1"><span className="text-slate-400">Mode</span>
                                <select value={pol.mode} disabled={!may} onChange={e => setPol({ ...pol, mode: e.target.value })} className="kz-input !py-1.5 !text-xs w-full">
                                    <option value="off">Off</option><option value="Audit">Audit — report only (start here)</option><option value="Enforce">Enforce — refuse the deploy</option>
                                </select></label>
                            <label className="space-y-1"><span className="text-slate-400">Images with</span>
                                <select value={pol.severity} disabled={!may} onChange={e => setPol({ ...pol, severity: e.target.value })} className="kz-input !py-1.5 !text-xs w-full">
                                    <option value="CRITICAL">Critical vulnerabilities</option><option value="HIGH">Critical or high vulnerabilities</option>
                                </select></label>
                        </div>
                        <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" disabled={!may} checked={pol.fixableOnly} onChange={e => setPol({ ...pol, fixableOnly: e.target.checked })} /> Only when a fixed version exists (recommended — otherwise there is nothing to deploy instead)</label>
                        <label className="block space-y-1"><span className="text-slate-400">Allowed anyway (one image per line, e.g. an accepted risk)</span>
                            <textarea rows={2} disabled={!may} value={pol.allow} onChange={e => setPol({ ...pol, allow: e.target.value })} className="kz-input !text-xs w-full font-mono" placeholder="quay.io/argoproj/argocd:v3.5.4" /></label>
                        {may ? <button onClick={() => save('policy', `/api/clusters/${clusterId}/security/policy`, { ...pol, allow: pol.allow })} disabled={busy === 'policy' || !polOk} className="kz-btn-primary !py-1.5 !text-xs">{busy === 'policy' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save and apply</button>
                            : <p className="text-slate-500">{limited ? 'The policy covers the whole cluster — an admin sets it.' : 'Operators and admins change this.'}</p>}
                        <Msg k="policy" />
                        {applied && (
                            <div className={`rounded-lg border px-3 py-2 ${applied.ok ? 'border-white/10 bg-black/20' : 'border-red-400/30 bg-red-500/10'}`}>
                                <p className="flex items-center gap-1.5 text-slate-200">{applied.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" /> : <XCircle className="w-3.5 h-3.5 text-red-300" />}
                                    {applied.ok ? (applied.mode === 'off' ? 'Policy removed from the cluster' : `${applied.mode === 'Enforce' ? 'Blocking' : 'Reporting'} ${applied.images} image${applied.images === 1 ? '' : 's'}`) : `Not applied: ${applied.message}`}
                                    <span className="text-slate-500">· {new Date(applied.at).toLocaleString()}</span></p>
                                {applied.images > 0 && <button onClick={() => setShowList(s => !s)} className="mt-1 text-blue-300 hover:underline">{showList ? 'Hide' : 'Show'} the images</button>}
                                {showList && <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-slate-300">{applied.list.map(i => <li key={i.image}>{i.image} <span className="text-red-300">{i.critical} critical</span>{i.high ? <span className="text-orange-200"> · {i.high} high</span> : null}</li>)}</ul>}
                                {applied.mode === 'Audit' && <p className="mt-1 text-slate-500">Audit results: Kyverno's policy reports (kubectl get policyreports -A), and the pods still start.</p>}
                            </div>
                        )}
                    </>)}
                </div>
            )}

            {/* weekly report */}
            {featuresKnown() && !featureIncluded('securityWeekly') ? <ProLock feature="securityWeekly">A weekly security summary of this cluster in Slack, Teams, email or Telegram: totals, the change since last week, what to fix first, compliance scores and the scanner's health.</ProLock> : (
                <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                    <div className="flex items-center gap-2"><Mail className="w-5 h-5 text-blue-300" /><h3 className="text-base font-semibold text-white">Weekly security report</h3></div>
                    <p className="text-slate-400">Sent to your alert channels (Workspace → Alerts: Slack, Teams, email, Telegram, webhook): critical / high / fixable totals, the change in 7 days, the 5 images to fix first, compliance scores, the image policy and any scanner problem — with a link to this page for the PDF.</p>
                    <HowTo id="weekly" steps={[
                        <>Add an alert channel first: <Link to="/alerts" className="text-blue-300 hover:underline">Workspace → Alerts</Link> (Slack, Teams, email, Telegram or webhook). Keep the event "Weekly security report" on.</>,
                        <>Tick <b>Send every week</b>, pick the day and hour (server time), click <b>Save</b>.</>,
                        <>Click <b>Send one now</b> to check that it arrives — the "Last sent" line updates.</>,
                        'Every week the report then arrives by itself; to stop it, untick and Save.'
                    ]} />
                    {wk && (<>
                        <label className="flex items-center gap-2 text-slate-200"><input type="checkbox" disabled={!may} checked={wk.on} onChange={e => setWk({ ...wk, on: e.target.checked })} /> Send every week</label>
                        <div className="flex flex-wrap items-center gap-2">
                            <select value={wk.day} disabled={!may} onChange={e => setWk({ ...wk, day: Number(e.target.value) })} className="kz-input !py-1.5 !text-xs">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
                            <span className="text-slate-400">at</span>
                            <select value={wk.hour} disabled={!may} onChange={e => setWk({ ...wk, hour: Number(e.target.value) })} className="kz-input !py-1.5 !text-xs">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select>
                            <span className="text-slate-500">server time ({a?.timezone})</span>
                        </div>
                        {may && (
                            <div className="flex flex-wrap gap-2">
                                <button onClick={() => save('weekly', `/api/clusters/${clusterId}/security/weekly`, wk)} disabled={busy === 'weekly' || !wkOk} className="kz-btn-primary !py-1.5 !text-xs">{busy === 'weekly' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save</button>
                                <button onClick={() => save('send', `/api/clusters/${clusterId}/security/weekly/send`, {}, 'POST')} disabled={busy === 'send' || !wkOk} className="kz-btn-ghost !py-1.5 !text-xs">{busy === 'send' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Send one now</button>
                            </div>
                        )}
                        <Msg k="weekly" /><Msg k="send" />
                        <p className="text-slate-500">{a?.weekly?.lastSent ? `Last sent ${new Date(a.weekly.lastSent).toLocaleString()}` : 'Not sent yet'}{a?.weekly?.on ? ` · next: ${DAYS[a.weekly.day]} ${String(a.weekly.hour).padStart(2, '0')}:00` : ''}</p>
                    </>)}
                </div>
            )}
        </div>
    )
}
