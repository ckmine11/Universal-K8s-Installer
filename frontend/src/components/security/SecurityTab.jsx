import { useState, useEffect, useCallback, useRef } from 'react'
import { BayHeader, SlotBoard } from '../ui/Bay'
import { Link } from 'react-router-dom'
import { ShieldAlert, RefreshCw, Loader2, AlertTriangle, ChevronDown, ChevronRight, Search, ExternalLink, Wrench, Download, FileText, CheckCircle2, XCircle, Activity, Box, KeyRound, Users, Sparkles, Table2 } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import ExternalSecretsCard from './ExternalSecretsCard'
import NetworkTest from './NetworkTest'
import { ScanProgress, SecurityTrend, TrivyCompliance, SecurityAutomation } from './SecurityExtras'
import { useFeatures, featureUsable, featureIncluded, featuresKnown } from '../../config/features'
import ProLock from '../ui/ProLock'
import { markSeen } from '../../utils/badgeSeen'

// Security of one cluster from the Trivy Operator's reports: is the scanner
// working, what to fix first, image vulnerabilities (per workload, image and
// CVE, with the fixed version), misconfigurations and RBAC risks (with Trivy's
// fix), secrets left in images (counts only) — and the same as CSV / PDF.
const SEV = {
    CRITICAL: { label: 'Critical', chip: 'text-red-300 border-red-400/30 bg-red-500/10' },
    HIGH: { label: 'High', chip: 'text-orange-200 border-orange-400/30 bg-orange-500/10' }
}
const ago = (iso) => {
    if (!iso) return null
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
    return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}
// public advisory page for a CVE / GHSA id
const advisory = (id) => /^CVE-\d{4}-\d+$/i.test(id) ? `https://nvd.nist.gov/vuln/detail/${id.toUpperCase()}` : /^GHSA-/i.test(id) ? `https://github.com/advisories/${id}` : null
// how an image gets its fix (server: services/securityReport.js fixAdvice)
const fixAdvice = (i) => i.fixVia?.kind === 'kubernetes' ? 'Part of Kubernetes itself: upgrade the cluster to the newest patch (cluster page → Upgrade) — the control plane gets the new image.'
    : i.fixVia?.kind === 'addon' ? `Comes with the ${i.fixVia.addon} add-on: update it under Add-ons → Manage & logs → Settings (newest version).`
        : 'Use a newer tag of this image that has these versions, or rebuild it on an updated base image, then deploy it — every workload that runs it gets the fix.'
const fixTitle = (i) => i.fixVia?.kind === 'kubernetes' ? 'Upgrade Kubernetes' : i.fixVia?.kind === 'addon' ? `Update the ${i.fixVia.addon} add-on` : 'Update'
const CSV_KINDS = [['vulnerabilities', 'Vulnerabilities (every CVE)'], ['images', 'Images and their fixes'], ['misconfigurations', 'Misconfigurations'], ['rbac', 'RBAC risks'], ['secrets', 'Secrets in images']]

function Counts({ c }) {
    return (
        <span className="flex flex-wrap gap-1 text-[11px] font-semibold">
            <span className={`rounded-md border px-1.5 py-0.5 ${c.critical ? SEV.CRITICAL.chip : 'border-white/10 text-slate-500'}`}>{c.critical} critical</span>
            <span className={`rounded-md border px-1.5 py-0.5 ${c.high ? SEV.HIGH.chip : 'border-white/10 text-slate-500'}`}>{c.high} high</span>
            <span className="rounded-md border border-white/10 px-1.5 py-0.5 text-slate-400">{c.medium} medium</span>
            <span className="rounded-md border border-white/10 px-1.5 py-0.5 text-slate-500">{c.low} low</span>
        </span>
    )
}

// critical / high / medium / low as one bar
function SeverityBar({ c, label }) {
    const total = c.critical + c.high + c.medium + c.low
    const parts = [['critical', 'bg-red-500'], ['high', 'bg-orange-400'], ['medium', 'bg-amber-300/80'], ['low', 'bg-slate-500']]
    return (
        <div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1"><span>{label}</span><span>{total}</span></div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/5" role="img" aria-label={`${label}: ${c.critical} critical, ${c.high} high, ${c.medium} medium, ${c.low} low`}>
                {total > 0 && parts.map(([k, cls]) => c[k] > 0 && <span key={k} className={cls} style={{ width: `${(c[k] / total) * 100}%` }} title={`${c[k]} ${k}`} />)}
            </div>
        </div>
    )
}

function Check({ c }) {
    return (
        <li className="text-[11px] text-slate-300">
            <span className={`rounded-md border px-1.5 py-0.5 font-semibold mr-1.5 ${SEV[c.severity]?.chip}`}>{SEV[c.severity]?.label}</span><span className="font-mono text-slate-400">{c.id}</span> {c.title}
            {c.fix && <span className="block mt-0.5 ml-1 text-emerald-200/90"><Wrench className="inline w-3 h-3 mr-1" />{c.fix}</span>}
        </li>
    )
}

function Vuln({ v }) {
    const link = advisory(v.id)
    return (
        <li className="grid grid-cols-[auto,1fr] gap-x-2 text-[11px]">
            <span className={`rounded-md border px-1.5 py-0.5 font-semibold h-fit ${SEV[v.severity]?.chip}`}>{SEV[v.severity]?.label}</span>
            <span className="text-slate-300 break-words">
                {link ? <a href={link} target="_blank" rel="noopener noreferrer" className="font-mono text-blue-300 hover:underline">{v.id}</a> : <span className="font-mono">{v.id}</span>}
                {v.score ? <span className="text-slate-500"> · {v.score}</span> : null}
                {' · '}<span className="font-mono">{v.pkg} {v.installed}</span>
                {v.fixed ? <span className="text-emerald-300"> → fixed in {v.fixed}</span> : <span className="text-slate-500"> · no fix yet</span>}
                {v.container && <span className="text-slate-500"> · {v.container}</span>}
                {v.title && <span className="block text-slate-500">{v.title}</span>}
            </span>
        </li>
    )
}

function Expandable({ head, children }) {
    const [open, setOpen] = useState(false)
    return (
        <li className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            <button onClick={() => setOpen(o => !o)} className="w-full flex flex-wrap items-center gap-3 text-left" aria-expanded={open}>
                {open ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
                {head}
            </button>
            {open && <div className="mt-3 ml-7 space-y-3">{children}</div>}
        </li>
    )
}

function WorkloadRow({ w }) {
    const mis = w.misconfig?.checks?.length || 0
    return (
        <Expandable head={<>
            <span className="flex-1 min-w-[200px]">
                <span className="block text-sm font-semibold text-white break-all">{w.name} <span className="text-[10px] font-medium text-slate-500">{w.kind} · {w.namespace}</span></span>
                <span className="block text-[11px] text-slate-400 font-mono break-all">{w.containers.map(c => c.image).filter(Boolean).join(', ') || '—'}</span>
            </span>
            {w.containers.length > 0 && <Counts c={w.counts} />}
            {w.fixable > 0 && <span className="flex items-center gap-1 text-[11px] text-emerald-300"><Wrench className="w-3 h-3" />{w.fixable} fixable</span>}
            {mis > 0 && <span className="text-[11px] text-amber-200">{mis} misconfiguration{mis === 1 ? '' : 's'}</span>}
        </>}>
            {w.vulns.length > 0 ? (
                <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Critical and high vulnerabilities{w.vulnCount > w.vulns.length ? ` (first ${w.vulns.length} of ${w.vulnCount} — the CSV has all)` : ''}</p>
                    <ul className="space-y-1.5">{w.vulns.map((v, i) => <Vuln key={i} v={v} />)}</ul>
                </div>
            ) : w.containers.length > 0 && <p className="text-[11px] text-slate-500">No critical or high vulnerabilities.</p>}
            {mis > 0 && (
                <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Failed checks and how to fix them</p>
                    <ul className="space-y-1.5">{w.misconfig.checks.map((c, i) => <Check key={i} c={c} />)}</ul>
                </div>
            )}
            {w.containers.length > 0 && <p className="text-[10px] text-slate-500">Scanned {w.containers.map(c => `${c.container} ${ago(c.updatedAt) || ''}`).join(' · ')}</p>}
        </Expandable>
    )
}

function ImageRow({ i }) {
    return (
        <Expandable head={<>
            <span className="flex-1 min-w-[200px]">
                <span className="block text-sm font-semibold text-white font-mono break-all">{i.image}</span>
                <span className="block text-[11px] text-slate-500">runs in {i.workloadCount} workload{i.workloadCount === 1 ? '' : 's'}{i.updatedAt ? ` · scanned ${ago(i.updatedAt)}` : ''}</span>
            </span>
            <Counts c={i.counts} />
            {(i.fixableCritical + i.fixableHigh) > 0 && <span className="flex items-center gap-1 text-[11px] text-emerald-300"><Wrench className="w-3 h-3" />{i.fixableCritical + i.fixableHigh} fixable</span>}
        </>}>
            {i.fixes.length > 0 ? (
                <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Package upgrades that fix its critical / high CVEs</p>
                    <ul className="space-y-1">{i.fixes.map(f => (
                        <li key={f.pkg} className="text-[11px] text-slate-300"><span className="font-mono">{f.pkg}</span> <span className="font-mono text-slate-500">{f.installed}</span> → <span className="font-mono text-emerald-300">{f.fixed}</span> <span className="text-slate-500">· {f.critical ? `${f.critical} critical ` : ''}{f.high ? `${f.high} high ` : ''}({f.cves.join(', ')})</span></li>
                    ))}</ul>
                    {i.fixCount > i.fixes.length && <p className="text-[11px] text-slate-500 mt-1">…and {i.fixCount - i.fixes.length} more (CSV "Images").</p>}
                    <p className="mt-2 text-[11px] text-emerald-200/90"><Wrench className="inline w-3 h-3 mr-1" />{fixAdvice(i)}</p>
                </div>
            ) : <p className="text-[11px] text-slate-500">{i.unfixed ? `${i.unfixed} critical / high vulnerabilit${i.unfixed === 1 ? 'y has' : 'ies have'} no fix yet — check again after the next scan.` : 'No critical or high vulnerabilities.'}</p>}
            <p className="text-[11px] text-slate-500 break-all">Workloads: {i.workloads.join(', ')}{i.workloadCount > i.workloads.length ? ' …' : ''}</p>
        </Expandable>
    )
}

function RoleRow({ r }) {
    return (
        <Expandable head={<>
            <span className="flex-1 min-w-[200px]">
                <span className="block text-sm font-semibold text-white break-all">{r.nameFromReport ? <span title="The role's name has a ':' and is not in Trivy's labels — this is the report's name">a system: role <span className="font-mono text-slate-400">({r.name})</span></span> : r.name} <span className="text-[10px] font-medium text-slate-500">{r.kind} · {r.namespace || 'cluster-wide'}{r.builtin ? ' · built into Kubernetes' : ''}</span></span>
            </span>
            <Counts c={r.counts} />
        </>}>
            {r.checks.length ? <ul className="space-y-1.5">{r.checks.map((c, i) => <Check key={i} c={c} />)}</ul> : <p className="text-[11px] text-slate-500">Only medium / low findings.</p>}
        </Expandable>
    )
}

// the scanner itself: running? scanning? when last? what is switched on?
function ScannerHealth({ data, canInstall, onOpenAddons }) {
    const tools = data.tools || {}
    const vt = tools.vulnerabilities || {}, op = tools.operator, sc = tools.scans
    const st = data.scanner?.settings
    const bad = ['missing', 'stopped', 'stuck', 'empty', 'failing', 'forbidden', 'error'].includes(vt.state)
    const srv = tools.dbServer
    const warn = ['stale', 'stalled'].includes(vt.state) || sc?.failed > 0
    const tone = bad ? 'border-red-400/30 bg-red-500/[0.06]' : warn ? 'border-amber-400/30 bg-amber-500/[0.06]' : 'border-emerald-400/25 bg-emerald-500/[0.05]'
    const Icon = bad ? XCircle : warn ? AlertTriangle : CheckCircle2
    const on = (k) => st ? st[k] !== false : null
    const scanners = [['Image vulnerabilities', on('vulnerabilities'), vt.state], ['Misconfigurations', on('configAudit'), tools.configAudit?.state], ['RBAC risks', on('rbac'), tools.rbac?.state], ['Secrets in images', on('secrets'), tools.secrets?.state]]
    return (
        <div className={`rounded-xl border p-4 ${tone}`}>
            <div className="flex flex-wrap items-start gap-3">
                <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${bad ? 'text-red-300' : warn ? 'text-amber-200' : 'text-emerald-300'}`} />
                <div className="flex-1 min-w-[220px]">
                    <p className="text-sm font-semibold text-white">
                        {vt.state === 'missing' ? 'Scanner not installed' : bad ? 'Scanner is not working' : warn ? 'Scanner needs attention' : 'Scanner is working'}
                    </p>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                        {vt.message || (vt.state === 'missing' ? 'The Trivy Operator is not installed on this cluster, so nothing is scanned.' : `Trivy Operator${op?.version ? ` ${op.version}` : ''}${op ? ` · ${op.ready}/${op.wanted} ready` : ''}${srv ? ` · KubeEZ database server ${srv.ready ? 'ready' : 'not ready'}` : ''} — new images are scanned within minutes, every image again every ${data.scanner?.rescanHours || 24} hours.`)}
                    </p>
                </div>
                {(bad || warn) && canInstall && <button onClick={onOpenAddons} className="kz-btn-ghost !py-1.5 !text-xs">Open Add-ons <ExternalLink className="w-3 h-3" /></button>}
            </div>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-lg bg-black/20 px-2.5 py-2"><p className="text-slate-500">Scans running</p><p className="text-white font-semibold">{sc ? sc.running : '—'}</p></div>
                <div className="rounded-lg bg-black/20 px-2.5 py-2"><p className="text-slate-500">Waiting to start</p><p className={`font-semibold ${sc?.stuck ? 'text-amber-200' : 'text-white'}`}>{sc ? sc.waiting : '—'}{sc?.stuck ? ` (${sc.stuck} stuck)` : ''}</p></div>
                <div className="rounded-lg bg-black/20 px-2.5 py-2"><p className="text-slate-500">Failed scans</p><p className={`font-semibold ${sc?.failed ? 'text-red-300' : 'text-white'}`}>{sc ? sc.failed : '—'}</p></div>
                <div className="rounded-lg bg-black/20 px-2.5 py-2"><p className="text-slate-500">Newest image scan</p><p className="text-white font-semibold">{ago(data.newestReport) || 'none yet'}</p></div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                {scanners.map(([label, enabled, state]) => (
                    <span key={label} className={`rounded-md border px-2 py-0.5 ${enabled === false ? 'border-white/10 text-slate-500' : state === 'ok' ? 'border-emerald-400/25 text-emerald-200' : 'border-white/10 text-slate-400'}`}
                        title={enabled === false ? 'switched off in the Trivy Operator settings' : state === 'ok' ? 'reports found' : 'no reports'}>
                        {enabled === false ? '○' : state === 'ok' ? '●' : '◌'} {label}{enabled === false ? ' (off)' : ''}
                    </span>
                ))}
                {st?.severity && <span className="rounded-md border border-white/10 px-2 py-0.5 text-slate-400">reports {st.severity === 'ALL' ? 'every severity' : `${st.severity.toLowerCase()} and up`}{st.ignoreUnfixed ? ', only with a fix' : ''}</span>}
            </div>
        </div>
    )
}

// Scan now: the reports (whole cluster or one namespace) are deleted and the operator scans again
function ScanNow({ clusterId, data, onStarted }) {
    const [open, setOpen] = useState(false)
    const nss = [...new Set((data.workloads || []).map(w => w.namespace))].sort()
    const [ns, setNs] = useState(data.limited ? nss[0] || '' : '')
    const [busy, setBusy] = useState(false)
    const [msg, setMsg] = useState(null)
    const last = data.scanner?.lastRescan
    const start = async () => {
        setBusy(true); setMsg(null)
        try {
            const res = await apiFetch(`/api/clusters/${clusterId}/security/rescan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ namespace: ns }) })
            const d = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(d.error || 'Could not start the scan')
            setMsg({ ok: true, text: `Started: ${d.result.reports} old reports removed${d.result.jobs ? `, ${d.result.jobs} old scan jobs cleared` : ''}${d.result.restarted ? ', operator restarted' : ''}. New results come in over the next 5–15 minutes — this page reads them again every 30 seconds.` })
            setOpen(false); onStarted()
        } catch (e) { setMsg({ ok: false, text: e.message }) } finally { setBusy(false) }
    }
    return (
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
                <RefreshCw className="w-4 h-4 text-blue-300" />
                <span className="flex-1 min-w-[200px] text-slate-300">
                    <span className="font-semibold text-white">Scan now</span> — scans run by themselves (new images within minutes, all again every {data.scanner?.rescanHours || 24} h). Scan now after fixing something, or to retry failed scans.
                    {last && <span className="block text-[11px] text-slate-500 mt-0.5">Last started {ago(last.at)} by {last.by} · {last.namespace ? `namespace ${last.namespace}` : 'whole cluster'}</span>}
                </span>
                {!open && <button onClick={() => setOpen(true)} className="kz-btn-ghost !py-1.5 !text-xs"><RefreshCw className="w-3.5 h-3.5" /> Scan now</button>}
            </div>
            {open && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <p className="w-full text-[11px] text-slate-400">1. Choose the whole cluster or one namespace · 2. Start the scan · 3. Watch it below in Scan progress (live) · 4. The results here fill up again as each scan finishes.</p>
                    <select value={ns} onChange={e => setNs(e.target.value)} className="kz-input !py-1.5 !text-xs max-w-[240px]" aria-label="What to scan">
                        {!data.limited && <option value="">Whole cluster (images, configuration, RBAC)</option>}
                        {nss.map(n => <option key={n} value={n}>Namespace {n}</option>)}
                    </select>
                    <button onClick={start} disabled={busy || (data.limited && !ns)} className="kz-btn-primary !py-1.5 !text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Start the scan</button>
                    <button onClick={() => setOpen(false)} className="kz-btn-ghost !py-1.5 !text-xs">Cancel</button>
                    <p className="w-full text-[11px] text-amber-200/80">The current results of {ns ? `namespace ${ns}` : 'the whole cluster'} disappear until the new scans finish (usually 5–15 minutes; bigger clusters longer). Download a CSV / PDF first if you need the old ones.</p>
                </div>
            )}
            {msg && <p className={`mt-2 text-[11px] ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
        </div>
    )
}

// How it works — in the page, for whoever opens it the first time
function HowItWorks() {
    const [open, setOpen] = useState(() => { try { return localStorage.getItem('kz-sec-how') !== 'closed' } catch { return true } })
    const toggle = () => { setOpen(o => { try { localStorage.setItem('kz-sec-how', o ? 'closed' : 'open') } catch { /* private mode */ } return !o }) }
    const steps = [
        ['1. Install the scanner', 'Add-ons → Security → Trivy Operator → Install. Nothing else to run: it watches the cluster by itself.'],
        ['2. Scans run automatically', 'Every new or changed workload is scanned within minutes, and every image again every 24 hours. "Scans running / Waiting / Failed" above show what it is doing right now. Scan now starts a new round yourself.'],
        ['3. Read the results', 'Fix first = what to do first (critical / high with a fix). Workloads, Images and CVEs = known vulnerabilities in the software inside the images. Misconfigurations = risky settings (root, privileged, no limits). RBAC = roles that give too much. Secrets = passwords / keys left inside images.'],
        ['4. Fix', 'Each finding says how: a newer image tag (change it in your deployment or Helm values, or update the add-on), or a setting to change. After deploying the fix, Scan now (or wait for the next round) to see it gone.'],
        ['5. Share', 'Download → Excel workbook (every list in one file: Summary, Fix first, Vulnerabilities, Images, Misconfigurations, RBAC, Secrets — worst first, coloured, with filters) or a CSV per list, for everyone; the PDF report (cover with totals, severity bar and the change in 7 days, contents, what to fix first, every critical / high finding) on Pro.'],
        ['Watch it live', 'Scan progress shows every scan as it runs: which workload, on which node, for how long, what is queued, what failed and why, and what finished with its critical / high count — live every 5 seconds while scans run.'],
        ['Track and enforce (below)', 'Trend: critical / high per day, and the change in 7 / 30 days. Kubernetes compliance: NSA, Pod Security Standards, CIS scores per control (Pro). Vulnerable image policy: Kyverno reports or refuses newly deployed vulnerable images (Pro). Weekly report to Slack / email (Pro).'],
        ['Company network / no internet?', 'If the scanner says it cannot download its database: Test the network (below the scanner status) checks proxy, company CA and firewall and gives settings to apply in one click — KubeEZ can deliver the database itself, and scan the images already on the nodes.']
    ]
    return (
        <div className="rounded-xl border border-blue-400/20 bg-blue-500/[0.04] text-xs">
            <button onClick={toggle} className="w-full flex items-center gap-2 px-3 py-2.5 text-left" aria-expanded={open}>
                {open ? <ChevronDown className="w-4 h-4 text-blue-300" /> : <ChevronRight className="w-4 h-4 text-blue-300" />}
                <span className="font-semibold text-white">How it works</span>
                <span className="text-slate-400">— what is scanned, when, and how to fix it</span>
            </button>
            {open && (
                <div className="grid gap-2 sm:grid-cols-2 px-3 pb-3">
                    {steps.map(([h, p]) => <div key={h} className="rounded-lg bg-black/20 px-3 py-2"><p className="font-semibold text-blue-100">{h}</p><p className="text-slate-300 mt-0.5 leading-relaxed">{p}</p></div>)}
                </div>
            )}
        </div>
    )
}

// download a file from the API (cookies go along), with the server's file name
async function download(url, fallback) {
    // never from the browser's cache: a file is the cluster's state right now
    const res = await apiFetch(url, { cache: 'no-store' })
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `Download failed (${res.status})`) }
    const blob = await res.blob()
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || fallback
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = href; a.download = name; a.click()
    setTimeout(() => URL.revokeObjectURL(href), 5000)
}

function ExportMenu({ clusterId, disabled }) {
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(null)
    const [err, setErr] = useState(null)
    const ref = useRef(null)
    useEffect(() => {
        if (!open) return
        const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
        document.addEventListener('mousedown', close)
        return () => document.removeEventListener('mousedown', close)
    }, [open])
    const pdfOk = featureUsable('securityReports')
    const get = async (key, url, name) => {
        setBusy(key); setErr(null)
        try { await download(url, name); setOpen(false) } catch (e) { setErr(e.message) } finally { setBusy(null) }
    }
    return (
        <div className="relative" ref={ref}>
            <button onClick={() => setOpen(o => !o)} disabled={disabled} className="kz-btn-ghost !py-1.5 !text-xs" aria-expanded={open}><Download className="w-3.5 h-3.5" /> Download</button>
            {open && (
                <div className="absolute right-0 z-20 mt-1 w-72 rounded-xl border border-white/10 bg-slate-900 p-1.5 shadow-xl">
                    <button onClick={() => get('xlsx', `/api/clusters/${clusterId}/security/report.xlsx`, 'security.xlsx')} className="w-full flex items-start gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/5">
                        {busy === 'xlsx' ? <Loader2 className="w-4 h-4 animate-spin text-emerald-300 mt-0.5" /> : <Table2 className="w-4 h-4 text-emerald-300 mt-0.5" />}
                        <span><span className="block text-xs font-semibold text-white">Excel workbook (.xlsx)</span><span className="block text-[11px] text-slate-400">Every list in one file — Summary, Fix first, Vulnerabilities, Images, Misconfigurations, RBAC, Secrets — worst first, coloured by severity, with filters</span></span>
                    </button>
                    {pdfOk ? (
                        <button onClick={() => get('pdf', `/api/clusters/${clusterId}/security/report.pdf`, 'security-report.pdf')} className="w-full flex items-start gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/5">
                            {busy === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin text-blue-300 mt-0.5" /> : <FileText className="w-4 h-4 text-blue-300 mt-0.5" />}
                            <span><span className="block text-xs font-semibold text-white">Security report (PDF)</span><span className="block text-[11px] text-slate-400">Scanner status, what to fix first, every critical / high finding with its fix</span></span>
                        </button>
                    ) : (
                        <Link to="/pricing" className="w-full flex items-start gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/5">
                            <Sparkles className="w-4 h-4 text-amber-200 mt-0.5" />
                            <span><span className="block text-xs font-semibold text-white">Security report (PDF) <span className="ml-1 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-200">Pro</span></span><span className="block text-[11px] text-slate-400">A report to share with your team or auditor — upgrade to Pro</span></span>
                        </Link>
                    )}
                    <p className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Each list — CSV (every column) or PDF (printable table)</p>
                    {CSV_KINDS.map(([k, label]) => (
                        <div key={k} className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-slate-200 hover:bg-white/5">
                            <span className="flex-1">{label}</span>
                            <button onClick={() => get(k, `/api/clusters/${clusterId}/security/export.csv?kind=${k}`, `security-${k}.csv`)} className="flex items-center gap-1 rounded border border-white/10 px-1.5 py-0.5 text-[11px] hover:bg-white/10" title="Every column, for tickets and other tools">
                                {busy === k ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3 text-slate-400" />}CSV
                            </button>
                            {pdfOk ? (
                                <button onClick={() => get(`${k}-pdf`, `/api/clusters/${clusterId}/security/export.pdf?kind=${k}`, `security-${k}.pdf`)} className="flex items-center gap-1 rounded border border-white/10 px-1.5 py-0.5 text-[11px] hover:bg-white/10" title="A printable table, worst first">
                                    {busy === `${k}-pdf` ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3 text-blue-300" />}PDF
                                </button>
                            ) : <Link to="/pricing" className="flex items-center gap-1 rounded border border-amber-400/20 px-1.5 py-0.5 text-[11px] text-amber-200" title="PDF downloads are part of Pro">PDF <span className="text-[9px] font-bold">PRO</span></Link>}
                        </div>
                    ))}
                    <p className="px-2.5 pt-1 text-[10px] text-slate-500">Every file is read from the cluster when you click — with every severity (critical, high, medium, low).</p>
                    {err && <p className="px-2.5 py-1.5 text-[11px] text-red-300">{err}</p>}
                </div>
            )}
        </div>
    )
}

export default function SecurityTab({ clusterId, canInstall, onOpenAddons }) {
    const featureOn = useFeatures()
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState(null)
    const [view, setView] = useState('fix')
    const [q, setQ] = useState('')
    const [fixable, setFixable] = useState(false)

    const load = useCallback(async (fresh = false) => {
        setLoading(true); setError(null)
        try {
            const res = await apiFetch(`/api/clusters/${clusterId}/security${fresh ? '?fresh=1' : ''}`)
            const d = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(d.error || 'Could not read the security reports')
            setData(d)
            markSeen(clusterId, 'security')   // seen: the sidebar badge clears until something new comes
        } catch (e) { setError(e.message) } finally { setLoading(false) }
    }, [clusterId])
    useEffect(() => { load() }, [load])
    // after Scan now: read again every 30 seconds for 15 minutes, while the new reports come in
    const [watchUntil, setWatchUntil] = useState(0)
    useEffect(() => {
        if (!watchUntil) return
        const t = setInterval(() => { if (Date.now() > watchUntil) { setWatchUntil(0); return } load(true) }, 30e3)
        return () => clearInterval(t)
    }, [watchUntil, load])

    const needle = q.trim().toLowerCase()
    const has = (...vals) => !needle || vals.some(v => v && String(v).toLowerCase().includes(needle))
    const workloads = (data?.workloads || []).filter(w => (!fixable || w.fixable > 0) && has(w.name, w.namespace, ...w.containers.map(c => c.image), ...w.vulns.map(v => v.id), ...w.vulns.map(v => v.pkg)))
    const images = (data?.images || []).filter(i => (!fixable || i.fixableCritical + i.fixableHigh > 0) && has(i.image, ...i.workloads, ...i.fixes.map(f => f.pkg)))
    const cves = (data?.cves || []).filter(c => (!fixable || c.fixed.length) && has(c.id, c.title, ...c.packages, ...c.images))
    const misconf = (data?.workloads || []).filter(w => w.misconfig?.checks?.length && has(w.name, w.namespace, ...w.misconfig.checks.map(c => c.id), ...w.misconfig.checks.map(c => c.title)))
    const roles = (data?.rbac || []).filter(r => has(r.name, r.namespace, r.kind, ...r.checks.map(c => c.id), ...r.checks.map(c => c.title)))
    const secrets = (data?.secrets || []).filter(x => has(x.name, x.namespace, x.image))
    const vt = data?.tools?.vulnerabilities
    const missing = vt?.state === 'missing' && !data?.workloads?.length
    const t = data?.totals

    const VIEWS = data ? [
        ['fix', `Fix first ${data.fixFirst?.length || 0}`],
        ['workloads', `Workloads ${data.workloads.length}`],
        ['images', `Images ${data.images?.length || 0}`],
        ['cves', `CVEs ${data.cveTotal}`],
        ['misconfig', `Misconfigurations ${misconf.length}`],
        ['rbac', `RBAC ${data.rbacTotals?.roles ?? data.rbac?.length ?? 0}`],
        ['secrets', `Secrets ${data.secrets?.length || 0}`]
    ] : []
    const cards = t ? [
        ['Critical findings', t.critical, t.critical ? 'text-red-300' : 'text-white', 'cves', ShieldAlert],
        ['High findings', t.high, t.high ? 'text-orange-200' : 'text-white', 'cves', ShieldAlert],
        ['CVEs with a fix', `${t.fixableCves} / ${t.cves}`, 'text-emerald-300', 'fix', Wrench],
        ['Images scanned', data.tools?.runningImages != null ? `${t.images} of ${data.tools.runningImages}` : t.images, data.tools?.runningImages && t.images < data.tools.runningImages / 2 ? 'text-amber-200' : 'text-white', 'images', Box],
        ['Misconfigured workloads', data.misconfig.workloads, data.misconfig.workloads ? 'text-amber-200' : 'text-white', 'misconfig', Activity],
        ['Risky roles (yours)', data.rbacTotals?.roles ?? 0, data.rbacTotals?.roles ? 'text-amber-200' : 'text-white', 'rbac', Users],
        ['Images with secrets', data.secrets?.length || 0, data.secrets?.length ? 'text-red-300' : 'text-white', 'secrets', KeyRound]
    ] : []
    const empty = (txt) => <p className="text-sm text-slate-500 py-2">{needle ? 'Nothing matches.' : txt}</p>

    return (
        <div className="space-y-5">
            <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-4">
                <BayHeader icon={ShieldAlert} title="Security" subtitle="What the Trivy Operator finds in the images that run here, in how workloads and roles are configured — worst first, with the fix for each."
                    status={t && !missing ? (t.critical ? 'bad' : t.high ? 'warn' : 'ok') : null}
                    statusLabel={t && !missing ? (t.critical ? `${data.cves.filter(c => c.severity === 'CRITICAL').length || t.critical} critical CVE${data.cves.filter(c => c.severity === 'CRITICAL').length === 1 ? '' : 's'}` : t.high ? `${t.high} high` : 'No critical or high') : null}>
                    {data?.at && <span className="text-[11px] text-slate-500">read {ago(data.at)}</span>}
                    <ExportMenu clusterId={clusterId} disabled={!data || missing} />
                    <button onClick={() => load(true)} disabled={loading} className="kz-btn-ghost !py-1.5 !text-xs" aria-label="Read again"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                </BayHeader>

                {error && <p className="flex items-center gap-1.5 text-xs text-red-300"><AlertTriangle className="w-3.5 h-3.5" />{error}</p>}
                {loading && !data && <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-blue-400" /></div>}
                {data?.limited && <p className="text-[11px] text-slate-500">Showing your namespaces only.</p>}

                <HowItWorks />
                {data && <ScannerHealth data={data} canInstall={canInstall} onOpenAddons={onOpenAddons} />}
                {data && canInstall && !missing && <ScanNow clusterId={clusterId} data={data} onStarted={() => { setWatchUntil(Date.now() + 15 * 60e3); load(true) }} />}
                {data && !missing && <ScanProgress clusterId={clusterId} watch={watchUntil > Date.now()} canInstall={canInstall} onRescan={() => { setWatchUntil(Date.now() + 15 * 60e3); load(true) }} />}
                {data && canInstall && <NetworkTest clusterId={clusterId} />}

                {missing && (
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 text-sm text-slate-300">
                        Install the Trivy Operator (Add-ons → Security). It scans every image that runs here, checks how workloads and roles are configured and looks for secrets left in images — results appear here after the first scans (a few minutes), and again every day.
                        {canInstall && <button onClick={onOpenAddons} className="ml-2 inline-flex items-center gap-1 text-blue-300 hover:underline">Open Add-ons <ExternalLink className="w-3 h-3" /></button>}
                    </div>
                )}

                {t && !missing && (
                    <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 rounded-xl border border-white/[0.06] bg-black/10 p-2">
                            {cards.map(([l, n, tone, v, Icon]) => (
                                <button key={l} onClick={() => setView(v)} className={`rounded-xl border p-3 text-left transition-colors ${view === v ? 'border-blue-400/40 bg-blue-500/10' : 'border-transparent hover:bg-white/[0.05]'}`}>
                                    <Icon className="w-3.5 h-3.5 text-slate-500 mb-1" />
                                    <p className={`text-xl font-bold ${tone}`}>{n}</p>
                                    <p className="text-[11px] text-slate-500">{l}</p>
                                </button>
                            ))}
                        </div>
                        <div className="grid sm:grid-cols-3 gap-4">
                            <SeverityBar c={t} label="Image vulnerabilities" />
                            <SeverityBar c={data.misconfig} label="Failed configuration checks" />
                            <SeverityBar c={data.rbacTotals || { critical: 0, high: 0, medium: 0, low: 0 }} label="RBAC findings" />
                        </div>
                        {data.images?.length > 0 && (
                            <div className="space-y-1.5">
                                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Images — a slot each, worst first · click one for its fixes</p>
                                <SlotBoard placeholder="Find an image" maxHeight="20rem" picked={null}
                                    onPick={(i) => { setView('images'); setQ(i.id); setTimeout(() => document.getElementById('security-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }}
                                    extraFilters={[['fix', 'Has a fix', i => i.fixable > 0]]}
                                    items={data.images.map(i => {
                                        const c = i.counts || {}
                                        const name = i.image.replace(/^(index\.)?docker\.io\/(library\/)?/, '').replace(/@sha256:.*$/, '')
                                        return {
                                            id: i.image, title: name.split('/').pop(), sub: name.split('/').slice(0, -1).join('/') || 'docker.io', search: (i.workloads || []).join(' '), fixable: (i.fixableCritical || 0) + (i.fixableHigh || 0),
                                            state: c.critical ? 'bad' : c.high ? 'warn' : 'ok', stateLabel: c.critical ? `${c.critical} critical` : c.high ? `${c.high} high` : 'Clean',
                                            chips: [c.critical && c.high ? { label: `${c.high} high`, tone: 'orange' } : null, (i.fixableCritical || i.fixableHigh) ? { label: `${(i.fixableCritical || 0) + (i.fixableHigh || 0)} fixable`, tone: 'green' } : null, { label: `${i.workloadCount || (i.workloads || []).length} workload${(i.workloadCount || (i.workloads || []).length) === 1 ? '' : 's'}`, tone: 'plain' }]
                                        }
                                    }).sort((a, b) => ({ bad: 0, warn: 1, ok: 2 }[a.state] - { bad: 0, warn: 1, ok: 2 }[b.state]))} />
                            </div>
                        )}
                    </>
                )}

                {data && !missing && (
                    <>
                        <div id="security-list" className="scroll-mt-24 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                            {VIEWS.map(([k, l]) => (
                                <button key={k} onClick={() => setView(k)} className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${view === k ? 'bg-blue-500/20 text-white' : 'text-slate-400 hover:bg-white/5'}`}>{l}</button>
                            ))}
                            {['workloads', 'images', 'cves'].includes(view) && <label className="flex items-center gap-1.5 text-[11px] text-slate-400 ml-2"><input type="checkbox" checked={fixable} onChange={e => setFixable(e.target.checked)} /> Only with a fix</label>}
                            <div className="relative ml-auto">
                                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search workloads, images, CVEs, checks" className="kz-input !py-1.5 !pl-8 !text-xs !w-60 max-w-full" aria-label="Search" />
                            </div>
                        </div>

                        {view === 'fix' && (
                            data.fixFirst?.length ? (
                                <div className="space-y-2">
                                    <p className="text-[11px] text-slate-400">The updates that remove the most critical and high vulnerabilities, best first. One updated image fixes every workload that runs it; Kubernetes' own images come with a cluster upgrade, add-on images with an add-on update.</p>
                                    <ol className="space-y-2">{data.fixFirst.filter(i => has(i.image, ...i.workloads)).map((i, n) => (
                                        <li key={i.image} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                                            <p className="text-sm text-white"><span className="text-slate-500 mr-1.5">{n + 1}.</span>{fixTitle(i)} <span className="font-mono font-semibold break-all">{i.image}</span></p>
                                            <p className="text-[11px] text-slate-400 mt-0.5">removes <span className="text-red-300 font-semibold">{i.fixableCritical} critical</span> and <span className="text-orange-200 font-semibold">{i.fixableHigh} high</span>{i.unfixed ? ` · ${i.unfixed} more have no fix yet` : ''} · in {i.workloadCount} workload{i.workloadCount === 1 ? '' : 's'}: {i.workloads.slice(0, 4).join(', ')}{i.workloadCount > 4 ? ' …' : ''}</p>
                                            <ul className="mt-1.5 space-y-0.5">{i.fixes.slice(0, 5).map(f => (
                                                <li key={f.pkg} className="text-[11px] text-slate-300"><Wrench className="inline w-3 h-3 mr-1 text-emerald-300" /><span className="font-mono">{f.pkg}</span> <span className="font-mono text-slate-500">{f.installed}</span> → <span className="font-mono text-emerald-300">{f.fixed}</span> <span className="text-slate-500">({f.cves.join(', ')})</span></li>
                                            ))}</ul>
                                            {i.fixCount > 5 && <p className="text-[11px] text-slate-500 mt-0.5">…and {i.fixCount - 5} more packages (Images tab)</p>}
                                            <p className="mt-1.5 text-[11px] text-emerald-200/90">How: {fixAdvice(i)}</p>
                                        </li>
                                    ))}</ol>
                                    {(data.misconfig.workloads > 0 || data.rbac?.length > 0 || data.secrets?.length > 0) && (
                                        <p className="text-[11px] text-slate-400">Also: {[data.misconfig.workloads && `${data.misconfig.workloads} misconfigured workload${data.misconfig.workloads === 1 ? '' : 's'}`, data.rbac?.length && `${data.rbac.length} risky role${data.rbac.length === 1 ? '' : 's'}`, data.secrets?.length && `secrets in ${data.secrets.length} image${data.secrets.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')} — each tab shows the fix.</p>
                                    )}
                                </div>
                            ) : empty(t?.cves ? 'No critical or high vulnerability has a fix yet — check again after the next scans.' : vt?.state === 'ok' ? 'No critical or high vulnerabilities to fix.' : 'No vulnerability results — see the scanner status above.')
                        )}

                        {view === 'workloads' && (workloads.length ? <ul className="space-y-2">{workloads.map(w => <WorkloadRow key={w.id} w={w} />)}</ul> : empty(vt?.state === 'ok' ? 'No scan results yet — the first scans take a few minutes after the Trivy Operator starts.' : 'No results.'))}

                        {view === 'images' && (images.length ? <ul className="space-y-2">{images.map(i => <ImageRow key={i.image} i={i} />)}</ul> : empty('No image has been scanned.'))}

                        {view === 'cves' && (
                            cves.length ? (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-[11px]">
                                        <thead><tr className="text-left text-slate-500 border-b border-white/10">
                                            <th className="py-1.5 pr-2 font-semibold">Severity</th><th className="py-1.5 pr-2 font-semibold">CVE</th><th className="py-1.5 pr-2 font-semibold">Package</th><th className="py-1.5 pr-2 font-semibold">Fixed in</th><th className="py-1.5 pr-2 font-semibold text-right">Workloads</th><th className="py-1.5 font-semibold">Images</th>
                                        </tr></thead>
                                        <tbody>{cves.map(c => (
                                            <tr key={c.id} className="border-b border-white/[0.05] align-top">
                                                <td className="py-1.5 pr-2"><span className={`rounded-md border px-1.5 py-0.5 font-semibold ${SEV[c.severity]?.chip}`}>{SEV[c.severity]?.label}</span></td>
                                                <td className="py-1.5 pr-2">{advisory(c.id) ? <a href={advisory(c.id)} target="_blank" rel="noopener noreferrer" className="font-mono text-blue-300 hover:underline">{c.id}</a> : <span className="font-mono">{c.id}</span>}{c.score ? <span className="text-slate-500"> · {c.score}</span> : null}{c.title && <span className="block text-slate-500">{c.title}</span>}</td>
                                                <td className="py-1.5 pr-2 font-mono text-slate-300">{c.packages.join(', ')}</td>
                                                <td className="py-1.5 pr-2 font-mono">{c.fixed.length ? <span className="text-emerald-300">{c.fixed.join(', ')}</span> : <span className="text-slate-500">no fix yet</span>}</td>
                                                <td className="py-1.5 pr-2 text-right text-slate-200">{c.workloads}</td>
                                                <td className="py-1.5 font-mono text-slate-400 break-all">{c.images.join(', ')}</td>
                                            </tr>
                                        ))}</tbody>
                                    </table>
                                    {data.cveTotal > data.cves.length && <p className="mt-2 text-[11px] text-slate-500">Showing the {data.cves.length} most severe of {data.cveTotal} — Download → CSV has all of them.</p>}
                                </div>
                            ) : empty('No critical or high CVEs.')
                        )}

                        {view === 'misconfig' && (misconf.length ? <ul className="space-y-2">{misconf.map(w => <WorkloadRow key={w.id} w={{ ...w, vulns: [], containers: [], fixable: 0 }} />)}</ul> : empty(data.tools?.configAudit?.state === 'ok' ? 'No critical or high misconfigurations.' : 'Configuration checks are off or not available.'))}

                        {view === 'rbac' && (() => {
                            const own = roles.filter(r => !r.builtin), builtin = roles.filter(r => r.builtin)
                            if (!roles.length) return empty(data.tools?.rbac?.state === 'ok' ? 'No risky roles found.' : 'RBAC checks are off or not available on this cluster.')
                            return (
                                <div className="space-y-3">
                                    {own.length ? <ul className="space-y-2">{own.map(r => <RoleRow key={`${r.namespace}/${r.kind}/${r.name}`} r={r} />)}</ul> : <p className="text-sm text-slate-500">No risky roles of your own (from you or your add-ons).</p>}
                                    {builtin.length > 0 && (
                                        <details className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                                            <summary className="cursor-pointer text-[11px] text-slate-400"><b className="text-slate-200">{builtin.length} of Kubernetes&apos; own roles</b> (cluster-admin, admin, edit, system:…) — powerful by design and managed by Kubernetes; not counted above. Check who is bound to them rather than changing them.</summary>
                                            <ul className="mt-2 space-y-2">{builtin.map(r => <RoleRow key={`${r.namespace}/${r.kind}/${r.name}`} r={r} />)}</ul>
                                        </details>
                                    )}
                                </div>
                            )
                        })()}

                        {view === 'secrets' && (
                            secrets.length ? (
                                <div className="space-y-2">
                                    <p className="text-[11px] text-slate-400">Passwords, keys or tokens were found inside these images. Remove them from the image, rotate them, and pass them as Kubernetes Secrets instead. KubeEZ shows where and how many — never the secrets themselves.</p>
                                    <ul className="space-y-2">{secrets.map(x => (
                                        <li key={`${x.namespace}/${x.name}/${x.container}`} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 flex flex-wrap items-center gap-3">
                                            <span className="flex-1 min-w-[200px]"><span className="block text-sm font-semibold text-white">{x.name} <span className="text-[10px] font-medium text-slate-500">{x.kind} · {x.namespace} · {x.container}</span></span><span className="block text-[11px] text-slate-400 font-mono break-all">{x.image}</span></span>
                                            <Counts c={x.counts} />
                                        </li>
                                    ))}</ul>
                                </div>
                            ) : empty(data.tools?.secrets?.state === 'ok' ? 'No secrets found in images.' : 'Secret scanning is off or not available.')
                        )}
                    </>
                )}
            </div>
            {data && !missing && !data.limited && <SecurityTrend clusterId={clusterId} />}
            {data && !missing && <TrivyCompliance clusterId={clusterId} />}
            {data && !missing && <SecurityAutomation clusterId={clusterId} canInstall={canInstall} limited={data.limited} />}
            {featureUsable('externalSecrets') && <ExternalSecretsCard clusterId={clusterId} />}
            {featuresKnown() && featureOn('externalSecrets') && !featureIncluded('externalSecrets') && <ProLock feature="externalSecrets">Whether External Secrets (Vault, AWS, GCP, Azure) are synced into the cluster, and refreshing them.</ProLock>}
        </div>
    )
}
