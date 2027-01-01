import { useState, useEffect, useMemo } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
    Bell, BookOpen, Server, Terminal, CheckCircle2, Cloud, Cpu, Shield, Users, Activity,
    Copy, Check, ArrowUpCircle, RotateCcw, Puzzle, DatabaseBackup, HeartPulse, Search,
    LifeBuoy, LayoutGrid, Info, AlertTriangle, Plus, HardDrive, Compass, ShieldCheck, Rocket,
    HelpCircle, Lock, Settings as SettingsIcon, X, Bot, PlugZap, Boxes, Layers, GitBranch, ToggleLeft } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { copyText } from '../utils/copyText'

// ── Small building blocks ────────────────────────────────────────────────────

function Code({ children }) {
    const [copied, setCopied] = useState(false)
    return (
        <div className="relative group">
            <pre className="bg-black/50 border border-white/5 rounded-xl p-4 pr-12 text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap break-all">{children}</pre>
            <button
                onClick={async () => { if (await copyText(children)) { setCopied(true); setTimeout(() => setCopied(false), 1500) } }}
                className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-400"
                title="Copy" aria-label={copied ? 'Copied' : 'Copy'}
            >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
        </div>
    )
}

function Note({ kind = 'info', children }) {
    const style = kind === 'warn'
        ? 'border-amber-500/20 bg-amber-500/5 text-amber-200'
        : kind === 'tip'
            ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-200'
            : 'border-blue-500/20 bg-blue-500/5 text-blue-200'
    const Icon = kind === 'warn' ? AlertTriangle : kind === 'tip' ? CheckCircle2 : Info
    return (
        <div className={`flex items-start gap-3 rounded-2xl border p-4 text-sm leading-relaxed ${style}`}>
            <Icon className="w-4 h-4 mt-0.5 shrink-0" />
            <div>{children}</div>
        </div>
    )
}

function Steps({ items }) {
    return (
        <ol className="space-y-3">
            {items.map((t, i) => (
                <li key={i} className="flex items-start gap-3 text-sm text-slate-300 leading-relaxed">
                    <span className="w-6 h-6 rounded-full bg-blue-500/15 text-blue-300 flex items-center justify-center text-xs font-black shrink-0">{i + 1}</span>
                    <span>{t}</span>
                </li>
            ))}
        </ol>
    )
}

function Table({ head, rows }) {
    return (
        <div className="overflow-x-auto rounded-2xl border border-white/5">
            <table className="w-full text-sm">
                <thead className="bg-white/[0.03] text-left">
                    <tr>{head.map((h, k) => <th key={k} className="px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-slate-400">{h}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={i} className="border-t border-white/5 align-top">
                            {r.map((c, j) => <td key={j} className={`px-4 py-2.5 ${j === 0 ? 'font-bold text-white whitespace-nowrap' : 'text-slate-400'}`}>{c}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

function Section({ id, Icon, color, title, intro, children }) {
    return (
        <section id={id} className="space-y-5 pt-14 border-t border-white/5 scroll-mt-24">
            <h2 className="text-2xl font-black tracking-tight text-white flex items-center">
                <Icon className={`w-6 h-6 mr-3 ${color}`} /> {title}
            </h2>
            {intro && <p className="text-slate-300 text-sm max-w-3xl leading-relaxed">{intro}</p>}
            {children}
        </section>
    )
}

function Faq({ items }) {
    return (
        <div className="space-y-2">
            {items.map(([q, a]) => (
                <details key={q} className="group rounded-2xl border border-white/5 bg-white/[0.02] px-4 py-3">
                    <summary className="cursor-pointer list-none flex items-center justify-between gap-3 text-sm font-bold text-white">
                        {q}<Plus className="w-4 h-4 text-slate-500 shrink-0 transition-transform group-open:rotate-45" />
                    </summary>
                    <p className="text-sm text-slate-400 leading-relaxed mt-2">{a}</p>
                </details>
            ))}
        </div>
    )
}

const H4 = ({ children }) => <h3 className="text-base font-black text-white pt-2">{children}</h3>
const P = ({ children }) => <p className="text-sm text-slate-400 leading-relaxed max-w-3xl">{children}</p>
const C = ({ children }) => <code className="text-blue-300 bg-blue-500/10 px-1.5 py-0.5 rounded text-[12px] [overflow-wrap:anywhere]">{children}</code>
const B = ({ children }) => <b className="text-white">{children}</b>

// ── Navigation (keywords make the search find a topic by what people type) ──

const NAV = [
    { title: 'Getting Started', items: [
        { id: 'intro', label: 'What is KubeEZ', k: 'overview about' },
        { id: 'quickstart', label: 'Quick Start', k: 'first cluster begin start' },
        { id: 'console', label: 'Finding Your Way', k: 'sidebar menu search ctrl k navigation recent tabs' },
        { id: 'overview-pulse', label: 'Overview: Pulse & Focus', k: 'pulse weather heartbeat node map pods today focus fix change timeline what changed' },
        { id: 'account', label: 'Sign-in & Password', k: 'login forgot reset change password email' },
        { id: 'requirements', label: 'Server Requirements', k: 'os ubuntu debian rocky cpu ram disk ports ssh' },
        { id: 'agents', label: 'Gateway Agent', k: 'private network tunnel saas firewall offline' }
    ] },
    { title: 'Clusters', items: [
        { id: 'deploy', label: 'Deploy a Cluster', k: 'install create new ha virtual ip control plane' },
        { id: 'connect', label: 'Connect an Existing Cluster', k: 'import existing connect eks aks gke oke digitalocean linode vultr ibm alibaba tencent civo scaleway ovh hetzner kubeadm k3s rke2 rancher openshift okd microk8s k0s tanzu talos eks anywhere arc kubeconfig agent helm private endpoint read-only full manage token serviceaccount gateway ssh' },
        { id: 'cluster-page', label: 'The Cluster Page', k: 'overview tabs' },
        { id: 'access', label: 'kubectl & Terminal', k: 'kubeconfig shell ssh node command' },
        { id: 'scale', label: 'Add Worker Nodes', k: 'scale join worker' },
        { id: 'upgrade', label: 'Upgrade Kubernetes', k: 'version update' },
        { id: 'resume', label: 'Resume a Failed Install', k: 'retry failed stopped' },
        { id: 'remove', label: 'Remove a Cluster', k: 'delete' }
    ] },
    { title: 'Add-ons', items: [
        { id: 'addons', label: 'Add-on Catalogue', k: 'ingress grafana prometheus longhorn argocd vault harbor jenkins ports' },
        { id: 'addon-settings', label: 'Settings & Updates', k: 'customize version helm yaml update new version' },
        { id: 'addon-manage', label: 'Health, Logs & Uninstall', k: 'repair reinstall logs failing' },
        { id: 'explorer', label: 'KubeEZ Explorer', k: 'ui resources topology timeline helm' },
        { id: 's3', label: 'S3 Object Storage', k: 'seaweedfs bucket' }
    ] },
    { title: 'Apps & Delivery', items: [
        { id: 'apps', label: 'Helm Apps', k: 'helm install upgrade rollback values release chart preview risk drift restore' },
        { id: 'delivery-settings', label: 'Environments & Delivery', k: 'environment protected chart repository freeze compare promote promotion pipeline registry pull secret auto-rollback' },
        { id: 'gitops', label: 'GitOps', k: 'argo cd argocd flux sync kustomization pull request merge request github gitlab bitbucket promote' },
        { id: 'ci', label: 'CI Webhook & Previews', k: 'deploy token webhook github actions gitlab ci jenkins preview environment pull request lead time' },
        { id: 'chat-deploy', label: 'Deploy from Chat', k: 'chatops slack telegram deploy confirm' },
        { id: 'guards', label: 'Deploy Guards', k: 'cve gate trivy cosign signature signing key sign verify risk score' },
        { id: 'operations', label: 'Day-2 Operations', k: 'hibernate wake schedule sleep debug container canary rollout argo rollouts keda autoscaling' },
        { id: 'security-scans', label: 'Security Scans', k: 'on-premises onprem air-gapped airgapped offline proxy firewall tls inspection company ca certificate network test database mirror trivy vulnerabilities cve scan scanner misconfiguration rbac role secrets fix first image update report pdf csv excel download export dashboard monitor' },
        { id: 'insight', label: 'Certificates & Metrics', k: 'certificates cert-manager renew expiry dora lead time cost metrics prometheus external secrets' },
        { id: 'features', label: 'Features & Plans', k: 'feature flags turn off on upgrade pro free' }
    ] },
    { title: 'Backups', items: [
        { id: 'etcd', label: 'Cluster Snapshots', k: 'etcd backup restore undo' },
        { id: 'volume-backups', label: 'Volume Backups', k: 'velero data pvc' },
        { id: 'offsite', label: 'Offsite Backups', k: 's3 r2 b2 wasabi minio encryption key' },
        { id: 'recovery', label: 'Disaster Recovery', k: 'control plane lost rebuild' },
        { id: 'config-backups', label: 'KubeEZ Config Backups', k: 'settings' }
    ] },
    { title: 'Operations', items: [
        { id: 'healing', label: 'Auto-Healing & Incidents', k: 'node down crash fix maintenance' },
        { id: 'alerts', label: 'Alerts', k: 'telegram slack teams whatsapp email webhook quiet hours' },
        { id: 'compliance', label: 'Compliance & Audit', k: 'cert-in dpdp iso cis report audit trail' },
        { id: 'roles', label: 'Team & Roles', k: 'admin operator viewer invite permissions custom role cluster access label access review namespace approval two-person temporary elevation kubeconfig' },
        { id: 'ai', label: 'KubeEZ AI', k: 'ai model sign in openrouter login google ollama lm studio vllm llama.cpp localai tgi jan openrouter mistral deepseek connect llm openai gemini claude groq engine fallback mask kill switch explain doctor incident what changed rollback undo dry-run quality test exam compare feedback risk score prediction memory leak specialist runbook chatops telegram slack hinglish yaml generate create advisor security cost savings fleet mcp claude cursor token ai-bom cyclonedx offline air-gapped learning fine-tuning dataset' },
        { id: 'security', label: 'Security & Privacy', k: 'encryption data credentials' },
        { id: 'plans', label: 'Plans', k: 'free pro enterprise pricing trial limits upgrade' }
    ] },
    { title: 'Help', items: [
        { id: 'troubleshooting', label: 'Troubleshooting', k: 'error problem not working' },
        { id: 'faq', label: 'FAQ', k: 'questions' },
        { id: 'server-setup', label: 'Server Setup', k: 'self-hosted smtp public url', selfHostedAdmin: true }
    ] }
]

export default function Docs() {
    const { user } = useAuth()
    const [active, setActive] = useState('intro')
    const [query, setQuery] = useState('')
    const [mode, setMode] = useState(null)
    const isAdmin = user?.role === 'admin' || user?.role === 'superadmin'
    // server-setup notes are for whoever runs the KubeEZ server (self-hosted), not for SaaS users
    const showServerSetup = isAdmin && mode && mode !== 'saas'

    useEffect(() => {
        fetch('/api/config').then(r => r.ok ? r.json() : {}).then(c => setMode(c.mode || 'selfhosted')).catch(() => setMode(null))
    }, [])

    // the search: topics by name and keyword first, then those whose text mentions every word
    const nav = useMemo(() => {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean)
        const has = (text) => words.every(w => text.toLowerCase().includes(w))
        const all = NAV.map(g => ({ ...g, items: g.items.filter(i => !i.selfHostedAdmin || showServerSetup) }))
        if (!words.length) return all
        const named = all.map(g => ({ ...g, items: g.items.filter(i => has(`${i.label} ${i.k}`)) })).filter(g => g.items.length)
        const found = new Set(named.flatMap(g => g.items))
        const mentioned = all.flatMap(g => g.items).filter(i => !found.has(i) && has(document.getElementById(i.id)?.textContent || ''))
        return mentioned.length ? [...named, { title: 'Mentioned in', items: mentioned }] : named
    }, [query, showServerSetup])

    // a link to one topic: /docs#upgrade
    const { hash } = useLocation()
    useEffect(() => {
        const id = hash.slice(1)
        if (!NAV.some(g => g.items.some(i => i.id === id))) return
        const t = requestAnimationFrame(() => { setActive(id); document.getElementById(id)?.scrollIntoView() })
        return () => cancelAnimationFrame(t)
    }, [hash, showServerSetup])

    // Highlight the section being read
    useEffect(() => {
        const obs = new IntersectionObserver(entries => {
            const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
            if (top) setActive(top.target.id)
        }, { rootMargin: '-20% 0px -70% 0px' })
        document.querySelectorAll('section[id]').forEach(s => obs.observe(s))
        return () => obs.disconnect()
    }, [showServerSetup])

    const go = (id) => {
        setActive(id)
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
        window.history.replaceState(window.history.state, '', `#${id}`)   // the address can be shared
    }

    const searchBox = (
        <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input type="search" name="docs-search" autoComplete="off" spellCheck={false} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search the docs…"
                onKeyDown={e => { const first = nav[0]?.items[0]; if (e.key === 'Enter' && query.trim() && first) go(first.id) }} aria-label="Search the docs"
                className="w-full bg-black/35 border border-white/10 focus:border-blue-500/40 rounded-xl pl-9 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none" />
            {query && <button onClick={() => setQuery('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white" aria-label="Clear"><X className="w-3.5 h-3.5" /></button>}
        </div>
    )

    return (
        <div className="min-h-screen py-8 px-4 sm:px-6">
            <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-4 gap-8">

                {/* Sidebar (desktop) */}
                <nav className="hidden lg:block lg:col-span-1">
                    <div className="sticky top-24 space-y-6 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
                        {searchBox}
                        {nav.length === 0 && <p className="text-xs text-slate-500">No topic matches “{query}”.</p>}
                        {nav.map(group => (
                            <div key={group.title}>
                                <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3">{group.title}</h3>
                                <ul className="space-y-2.5">
                                    {group.items.map(item => (
                                        <li key={item.id}>
                                            <button onClick={() => go(item.id)}
                                                className={`text-xs font-bold tracking-wide transition-all text-left ${active === item.id
                                                    ? 'text-blue-400 pl-2 border-l-2 border-blue-400'
                                                    : 'text-slate-400 hover:text-white border-l-2 border-transparent'}`}>
                                                {item.label}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                </nav>

                {/* Topics (phones/tablets) */}
                <div className="lg:hidden space-y-3">
                    {searchBox}
                    {nav.length === 0 && <p className="text-xs text-slate-500">No topic matches “{query}”.</p>}
                    <div className="-mx-4 px-4 flex gap-2 overflow-x-auto pb-2">
                        {nav.flatMap(g => g.items).map(item => (
                            <button key={item.id} onClick={() => go(item.id)}
                                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border ${active === item.id ? 'bg-blue-600 border-blue-500 text-white' : 'border-white/10 text-slate-400'}`}>
                                {item.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="lg:col-span-3 pb-16 min-w-0">

                    {/* ── Getting started ─────────────────────────────── */}
                    <section id="intro" className="space-y-6 scroll-mt-24">
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 flex items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-br from-blue-500/20 via-indigo-500/10 to-violet-500/20 shadow-glow"><BookOpen className="w-6 h-6 text-blue-200" /></div>
                            <div>
                                <div className="text-[11px] font-bold uppercase tracking-[0.22em] text-blue-300/80">Help</div>
                                <h1 className="font-display text-[28px] font-bold text-white tracking-tight">KubeEZ Documentation</h1>
                                <p className="text-sm text-slate-400 mt-1">Production Kubernetes on your own servers, without the ops work</p>
                            </div>
                        </div>
                        <P>
                            KubeEZ installs Kubernetes on servers you own (bare metal, VMs, any cloud) and then keeps it running for you:
                            upgrades, add-ons, backups, auto-healing, alerts and compliance reports, all from one console.
                            Every job shows a live log, and when something fails you see the reason and how to fix it.
                        </P>
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                            {[
                                [Server, 'Deploy', 'A guided install with checks before anything changes. Single node or highly available.'],
                                [ArrowUpCircle, 'Upgrade', 'One click per Kubernetes version, with a safety check and a snapshot first.'],
                                [Puzzle, 'Add-ons', '29 ready add-ons (monitoring, storage, GitOps, security, logging) with settings and updates.'],
                                [DatabaseBackup, 'Back up', 'Cluster snapshots with preview and undo, volume data, encrypted offsite copies, disaster recovery.'],
                                [HeartPulse, 'Heal', 'Watches every cluster around the clock, fixes common problems and explains the rest.'],
                                [ShieldCheck, 'Comply', 'CERT-In, DPDP, ISO 27001 and CIS checks, audit trail and auditor-ready reports.'],
                                [Boxes, 'Ship apps', 'Helm apps with previews, risk scores and drift; environments, promotions, CI webhook, preview environments, deploy from chat.'],
                                [GitBranch, 'GitOps', 'Argo CD and Flux apps on one list, Sync now, new apps, promotions by pull request.'],
                                [Bot, 'Ask AI', 'Questions about your clusters in English or Hinglish, answered from live data by the AI you connect.']
                            ].map(([Icon, t, d]) => (
                                <div key={t} className="rounded-2xl border border-white/5 bg-white/[0.02] p-4">
                                    <div className="flex items-center gap-2 mb-1"><Icon className="w-4 h-4 text-blue-400" /><span className="text-sm font-black text-white">{t}</span></div>
                                    <p className="text-xs text-slate-400 leading-relaxed">{d}</p>
                                </div>
                            ))}
                        </div>
                    </section>

                    <Section id="quickstart" Icon={Rocket} color="text-blue-400" title="Quick Start"
                        intro="Your first cluster takes about 15–30 minutes, depending on the servers and the add-ons you pick.">
                        <Steps items={[
                            <><B>Prepare the servers.</B> One server is enough to start; three control-planes give real high availability. Check the <button onClick={() => go('requirements')} className="text-blue-400 hover:underline">server requirements</button>.</>,
                            <><B>Connect your network</B> (hosted KubeEZ only): open <B>Gateway agents</B> and install the agent on any machine in the same network as the servers. It needs no open ports.</>,
                            <><B>Deploy.</B> Click <B>Deploy cluster</B>, enter the servers&apos; IPs and SSH login, pick the Kubernetes version and add-ons, then start.</>,
                            <><B>Use it.</B> Open the cluster: download the <B>Kubeconfig</B> for kubectl, browse everything in the <B>Explorer</B>, and find the add-on logins under <B>Add-ons → Access & logins</B>.</>,
                            <><B>Stay safe.</B> Add an alert channel (<B>Alerts</B>), connect <B>Offsite Backup</B> in the cluster&apos;s Backups tab, and invite your team (<B>Team & Roles</B>).</>
                        ]} />
                    </Section>

                    <Section id="console" Icon={LayoutGrid} color="text-sky-400" title="Finding Your Way"
                        intro="Everything is in the sidebar, grouped by what you want to do. On a phone, open it with the ☰ button.">
                        <Table head={['Sidebar', 'What you find there']} rows={[
                            ['Home', 'Clusters (all your clusters with health, nodes, version and add-ons), Incidents (what auto-healing found and did), Compliance (scores, findings, reports, audit trail) and Fleet (every cluster on one page, riskiest first).'],
                            ['Cluster · name', 'The cluster you opened last: Overview, Explorer, Apps, GitOps, Security, Certificates, Delivery metrics, Add-ons, Backups. Click the heading to switch cluster; you stay on the same section. Security shows new critical vulnerabilities, and Certificates new certificate problems (red: expired or failing, amber: expiring soon) — opening the tab clears the number until something new comes.'],
                            ['Add & connect', 'Deploy new cluster (the install wizard), Existing clusters (bring in EKS, AKS, GKE, k3s, … — with tabs for connection agents and setup guides) and Gateway agents (reach servers in private networks). Two kinds of agent: a Gateway agent runs on a server so KubeEZ can install or manage it over SSH from outside; a connection agent runs inside an existing cluster so KubeEZ can reach its API.'],
                            ['AI', 'Ask AI, Create YAML, Advisor, What changed and AI settings.'],
                            ['Workspace', 'Delivery settings (environments, repositories, freezes, tokens, previews, promotions), Team & Roles, Approvals, Alerts and Settings. Team & Roles and Alerts are for admins; in Settings everyone can change their own password.'],
                            ['Help', 'This guide, and what each plan includes.'],
                            ['Platform', 'Super Admin only: Admin Console (workspaces and their people, plans, every cluster, incidents, the server itself) and Server features (what this server offers).']
                        ]} />
                        <P>Each page is in the sidebar once. The arrow next to a group heading folds it (remembered in this browser). On a phone the cluster's sections are also tabs at the top of the cluster page.</P>
                        <P>Press <C>Ctrl</C> + <C>K</C> (<C>⌘K</C> on a Mac) anywhere to jump to a cluster, a page or a tab of any cluster — several words narrow it (<C>prod security</C>). What you opened last is listed first; <B>Today's focus</B> and the theme switch are there too. The <B>palette</B> button in the top bar chooses the theme and an accent colour (Ocean, Teal, Fuchsia, Sunset); on a phone a bar at the bottom holds Clusters, your last cluster, Search, Incidents and the full Menu. The <B>✦</B> button in the top bar lists new add-on versions, and the bell shows open incidents.</P>
                    </Section>

                    <Section id="overview-pulse" Icon={LayoutGrid} color="text-emerald-400" title="Cluster Overview: Pulse, Focus, Timeline"
                        intro="The top of a cluster's Overview tells you in seconds whether it is fine, what to do first and what changed.">
                        <Table head={['', 'What it shows']} rows={[
                            ['Weather', 'Clear (all fine) · Cloudy (busy nodes, pods starting, critical vulnerabilities) · Rain (pods crashing, an open incident) · Storm (a node down, several incidents) — with the reason.'],
                            ['Heartbeat', "The nodes' average CPU (blue) and memory (pink) while the page is open — hover for a moment. Needs metrics-server."],
                            ['Node bay', 'Pick a node: its CPU, memory and pods in use (the tick is what pods requested) and a slot per pod — state, 🔥 critical vulnerabilities, restarts; big pods get wider slots. "Needs a look", the namespace list and "Find a pod" narrow it.'],
                            ['Pods panel', 'The node\'s pods, most at risk first. Click one for its owner, requests, images, risk score (state, restarts, vulnerabilities, missing requests) and what to do, with its logs one click away.'],
                            ["Today's focus", 'The most urgent things from every tab — crashing pods, nodes down, incidents, critical vulnerabilities, certificates, Explorer findings, a waiting upgrade — with Fix it. Red first; top 3 shown.'],
                            ['Change timeline (Pro)', 'What changed, by day: changes in KubeEZ and who made them (admin, auditor), incidents and their end, Kubernetes warnings, security up / down. 24 h, 72 h or 7 days.']
                        ]} />
                        <Note>Everything refreshes by itself (the map every 15 seconds, the focus every minute). Members limited to some namespaces see only theirs.</Note>
                        <H4>The other tabs look the same</H4>
                        <P>Apps, GitOps, Security, Certificates, Delivery metrics and Add-ons open with status lights, numbers along the top and a <B>slot per item</B> (release, app, image, certificate, workload, add-on) with its state and chips. <B>Needs a look</B>, the tab's filters and <B>Find</B> narrow the slots; <B>click a slot</B> to jump to that item in the detailed list below, where its actions are.</P>
                    </Section>

                    <Section id="account" Icon={Shield} color="text-emerald-400" title="Sign-in & Password"
                        intro="Sign in with your username or your email address.">
                        <H4>Forgot your password</H4>
                        <Steps items={[
                            <>On the sign-in page click <B>Forgot password?</B> and enter your email or username.</>,
                            'Enter the 6-digit code from the email (it is valid for 15 minutes).',
                            'Choose a new password of at least 8 characters. You are signed out everywhere else, and you get an email confirming the change.'
                        ]} />
                        <Note>No email? Ask a workspace admin: <B>Team & Roles</B> → the 🔑 button on your card sets a new password for you.</Note>
                        <H4>Change your password</H4>
                        <P>Click your name at the bottom of the sidebar → <B>Change password</B>. You stay signed in here; your other sessions are signed out.</P>
                        <P>After several wrong passwords in a row an account is locked for a short while, to stop password guessing.</P>
                    </Section>

                    <Section id="requirements" Icon={Cpu} color="text-orange-400" title="Server Requirements">
                        <Table head={['', 'What you need']} rows={[
                            ['Operating system', 'Ubuntu 22.04 / 24.04, Debian 12, Rocky Linux 9, AlmaLinux 9, Fedora, Amazon Linux 2023, RHEL 8 / 9. CentOS 7 / RHEL 7 work up to Kubernetes 1.34.'],
                            ['Control plane', '2 vCPU and 4 GB RAM recommended.'],
                            ['Workers', '2 vCPU and 2 GB RAM minimum. More for your apps and add-ons.'],
                            ['Disk', '20 GB or more; upgrades need 2 GB free on /var.'],
                            ['Internet', 'Outbound HTTPS to download Kubernetes and container images.'],
                            ['Between servers', 'The servers must reach each other (ports 6443, 10250 and 30000–32767).'],
                            ['Login', 'root, or a user with sudo, over SSH (port 22). For a user other than root, KubeEZ asks before it adds a sudo rule (see Deploy a Cluster).']
                        ]} />
                        <Note>If KubeEZ says <B>SSH connection refused</B>, the server has no SSH service. On Ubuntu / Debian run:</Note>
                        <Code>{"sudo apt-get update && sudo apt-get install -y openssh-server && sudo systemctl enable --now ssh && { command -v ufw >/dev/null && sudo ufw allow ssh || true; }"}</Code>
                    </Section>

                    <Section id="agents" Icon={Activity} color="text-emerald-400" title="Gateway Agent"
                        intro="With hosted KubeEZ, your servers are usually in a private network that KubeEZ cannot reach. The Gateway Agent is a small program you run inside that network. It connects out to KubeEZ over an encrypted connection, so you open no firewall ports.">
                        <Steps items={[
                            <>Open <B>Gateway agents</B> and click <B>Generate Token</B>.</>,
                            'Copy the one-line installer and run it on any machine in the network (Linux, macOS or Windows).',
                            <>The agent shows as <B>Online</B>. Every cluster in the workspace is now managed through it.</>
                        ]} />
                        <Table head={['Situation', 'What happens']} rows={[
                            ['Network drop or restart', 'The agent reconnects by itself and runs as a service, so it comes back after a reboot.'],
                            ['Windows with a work (Microsoft Entra ID) account', 'Windows does not let the agent start at boot for that account; the installer starts it when you log in instead. Run the installer in a normal PowerShell.'],
                            ['A company network that inspects HTTPS', 'The agent trusts the certificates the computer trusts, so it connects. If you can, ask IT to exempt KubeEZ: inspection can read what the agent carries.'],
                            ['The installer says the agent did not start', 'It shows the agent’s last log lines, or the command to start it by hand and see the error.'],
                            ['After a KubeEZ update', 'Run the install command again (same token): a new agent checks the servers’ SSH host keys and passes sudo passwords safely.'],
                            ['Agent offline', 'You get an alert, and another one when it is back. Its clusters show as unreachable meanwhile.'],
                            ['Agent removed from the machine', <>Gateway agents → the agent → <B>Install command</B> (<B>Reinstall</B> while it is online) shows the same command again. Running it twice is safe.</>],
                            ['Agent deleted in KubeEZ', 'Its token stops working and the agent stops.']
                        ]} />
                        <P>Check the agent on Linux, macOS and Windows:</P>
                        <Code>{"sudo systemctl status kubeez-agent && journalctl -u kubeez-agent -f      # Linux (with sudo)\ntail -f ~/.kubeez-agent/agent.log                                          # macOS, Linux without systemd\nGet-Content \"$HOME\\.kubeez-agent\\agent.log\" -Tail 50 -Wait                 # Windows PowerShell"}</Code>
                        <Note>The install command contains the agent's token — treat it like a password. If it leaks, generate a new token and remove the old agent.</Note>
                        <Note kind="tip">Self-hosted KubeEZ on the same network as your servers connects to them directly. You only need the agent for servers it cannot reach.</Note>
                    </Section>

                    {/* ── Clusters ────────────────────────────────────── */}
                    <Section id="deploy" Icon={Terminal} color="text-rose-400" title="Deploy a Cluster">
                        <Steps items={[
                            <>Click <B>Deploy new cluster</B> in the sidebar (or <B>New cluster</B> in the top bar).</>,
                            'Add the control-plane and worker servers: IP, SSH user and password or key. KubeEZ checks each one: connection, OS, CPU, memory and ports.',
                            <>For a user other than root, tick or untick <B>Let KubeEZ set up sudo</B>: KubeEZ adds <C>/etc/sudoers.d/kubeez-&lt;user&gt;</C> (sudo without a password), sends your password to sudo on its input — never in a command line — and removes the rule when you delete the cluster. Unticked, you set sudo up yourself.</>,
                            'Pick the Kubernetes version (1.27 – 1.37) and the network plugin (Flannel or Calico). Calico gets the release tested with your Kubernetes version and upgrades bring it along; Flannel runs on every version.',
                            <>Choose add-ons. <B>Nginx Ingress</B> and the <B>KubeEZ Explorer</B> are selected for you; press <B>Customize</B> on an add-on to change its settings first.</>,
                            'Review and start. Each step streams a live log. If something fails, you see why, with Auto-Fix & Resume where possible.'
                        ]} />
                        <H4>High availability</H4>
                        <P>With 2 or more control-planes, enter a <B>virtual IP</B>: a free address in their network. One control-plane holds it, and another takes it over within seconds if that server dies. kubectl, workers and KubeEZ all use the virtual IP.</P>
                        <H4>The server's identity (SSH host key)</H4>
                        <P>The first check records each server's SSH host key. If a server later shows a different key, KubeEZ stops <B>before</B> it sends your password and shows both keys. Reinstalled the server? An admin clicks <B>Trust the new key</B> (it is in the audit trail). If you did not, do not trust it — someone may be intercepting the connection.</P>
                        <Note>Use <B>3 control-planes</B> for real high availability: the cluster keeps running while 2 of 3 are up. With 2, losing either one stops the cluster API. The virtual IP must be unused, outside your DHCP range, and in the same network as the control-planes.</Note>
                    </Section>

                    <Section id="connect" Icon={PlugZap} color="text-sky-400" title="Connect an Existing Cluster"
                        intro="Bring the Kubernetes you already run into KubeEZ — EKS, AKS, GKE, OKE, DigitalOcean, Linode, k3s, RKE2, OpenShift, kubeadm or any other — without reinstalling anything.">
                        <P>Sidebar → <B>Existing clusters</B> → <B>Add existing cluster</B>. Pick where it runs (Cloud / On-prem / Other) and the provider, give it a name, choose what KubeEZ may do, and run the one command shown — wherever <C>kubectl</C> already works for the cluster (your laptop, a bastion, a node). Every provider has a setup guide (Existing clusters → <B>Setup guides</B>) with the exact commands and troubleshooting.</P>
                        <H4>Three ways in</H4>
                        <Table head={['', '']} rows={[
                            [<B>KubeEZ agent (recommended)</B>, <>One <C>kubectl apply</C> (or <C>helm upgrade --install</C>). A small agent runs in the namespace <C>kubeez-system</C> and connects <B>out</B> to KubeEZ over HTTPS — nothing is opened towards the cluster. Works for private endpoints (EKS / AKS / GKE private clusters), firewalls and on-prem clusters behind NAT. It reaches only that cluster's API and Services.</>],
                            [<B>Connect command</B>, <>A short script (<C>sh</C> or PowerShell) creates KubeEZ's own login in the cluster and sends KubeEZ only the API address, its CA and that login's token. Your <C>aws</C> / <C>gcloud</C> / <C>kubelogin</C> sign-in never leaves your machine. KubeEZ then reaches the API directly (public endpoints, or self-hosted KubeEZ in the same network) or through your <B>Gateway Agent</B> for on-prem clusters.</>],
                            [<B>Paste a kubeconfig</B>, <>KubeEZ uses it <B>once</B> to create its own login and forgets it — only that token is kept. Not for kubeconfigs that sign in through a cloud CLI (use the connect command), and with <C>kubectl config view --raw --minify --flatten</C> so the certificates are inline.</>]
                        ]} />
                        <Note>KubeEZ Cloud never connects to a private address itself: a private API server is reached through your Gateway Agent or the KubeEZ agent.</Note>
                        <H4>Read-only or Full manage</H4>
                        <P><B>Read-only</B> (the default): KubeEZ watches, alerts, explains and advises — and changes nothing. It never reads Secrets. <B>Full manage</B>: KubeEZ may also install add-ons, run fixes and backups, apply YAML, give members their own scoped kubeconfig and open the cluster terminal (it gets cluster-admin; every action is audited and follows your team roles). Switch any time in the cluster's connection settings: going down is immediate, going up asks you to run the command again as a cluster admin.</P>
                        <H4>What works on an imported cluster</H4>
                        <Table head={['', '']} rows={[
                            ['Always', 'Dashboard and health, incidents and alerts, the risk score, Fleet, KubeEZ AI (Ask AI, explanations, summaries), Advisor, What changed, compliance (the Kubernetes checks), team roles and cluster rules.'],
                            ['With Full manage', 'Add-ons (except Longhorn and Harbor, which prepare the nodes themselves), the KubeEZ Explorer, volume backups (Velero), automatic and AI fixes, applying YAML, per-member kubeconfigs, and the cluster terminal — kubectl and helm run as you, with your role, no pipes or other programs.'],
                            ['Done by the provider', 'etcd backups — the cloud runs the control plane. Without a cloud account, Kubernetes upgrades and node pools also stay in the provider console; KubeEZ shows the version and the risk, and tells you why.'],
                            ['With a cloud account', <>EKS, AKS, GKE, OKE, DOKS and LKE: Connected clusters → the cluster → <B>Node pools &amp; upgrades</B>. Give KubeEZ a cloud login that may only read and update that cluster (the panel shows the exact IAM / role commands). It is checked against the cluster first, stored encrypted and never shown again. Then: see every node pool (cloud count next to the ready nodes Kubernetes sees), resize it (or its min–max when autoscaled), upgrade the control plane to a version the provider offers, and upgrade or recycle each pool after it. Upgrades follow the two-person rule when it is on; every change is in the audit log.</>],
                            ['On-prem with SSH', <>Connection settings → <B>Add SSH</B>: every node is checked (SSH works, it is a node of this cluster). On <B>kubeadm</B> clusters KubeEZ then takes etcd snapshots, upgrades (with SSH on every node) and adds nodes like on its own clusters; on k3s, RKE2 and others it opens node shells and runs the node checks.</>]
                        ]} />
                        <H4>Manage the connection</H4>
                        <P>Connected clusters lists every imported cluster with how it is reached, its access, its nodes and the last check (every 5 minutes). Per cluster: <B>Check now</B>, <B>Renew the token</B>, switch the access, <B>Reconnect</B> or <B>Move to the KubeEZ agent</B>, <B>Add SSH</B> (on-prem) and <B>Disconnect</B> — with Full manage KubeEZ also removes its own login and agent from the cluster; otherwise it shows the cleanup command. The agent updates itself when it restarts: <C>kubectl -n kubeez-system rollout restart deploy/kubeez-agent</C>.</P>
                        <Note kind="warn">The login KubeEZ keeps is a token of its own ServiceAccount (<C>kubeez</C> in <C>kubeez-system</C>), stored encrypted and never shown. Commands for imported clusters run on the KubeEZ server in a sandbox: a separate user for each cluster, no access to KubeEZ's own files, and only kubectl and helm — the node tools (df, systemctl, kubeadm…) answer "not available" instead of looking at the KubeEZ server.</Note>
                    </Section>

                    <Section id="cluster-page" Icon={LayoutGrid} color="text-sky-400" title="The Cluster Page"
                        intro="Open a cluster from Clusters. The buttons at the top (Kubeconfig, Terminal, Scale, Upgrade) act on the whole cluster; the tabs below hold the details.">
                        <Table head={['Tab', 'What you find there']} rows={[
                            ['Overview', 'Version, network plugin, nodes and API address, a health score, and live CPU, memory and disk.'],
                            ['Explorer', 'Every resource in the cluster: YAML, logs, events, topology, timeline and Helm releases.'],
                            ['Apps', <>Helm releases: install, upgrade with a preview and a risk score, roll back, drift. Below them: canary rollouts, autoscaling, app metrics, cost per app, hibernate and debug containers. See <button onClick={() => go('apps')} className="text-blue-400 hover:underline">Helm Apps</button>.</>],
                            ['GitOps', 'Argo CD and Flux apps: sync and health, Sync now, new apps.'],
                            ['Security · Certificates', 'Trivy: scanner status, what to fix first, vulnerabilities, misconfigurations, RBAC risks and secrets in images, each with its fix; CSV and PDF (Pro) download. cert-manager certificates, expiry and Renew now.'],
                            ['Delivery metrics', 'DORA delivery metrics of the cluster.'],
                            ['Add-ons', <><B>Access & logins</B>: addresses, usernames and passwords of the add-ons. <B>Manage & logs</B>: health, logs, settings, updates, install and uninstall.</>],
                            ['Backups', 'Cluster snapshots, restore, offsite backup, volume backups and disaster recovery.']
                        ]} />
                        <P>If an install or upgrade failed, a banner at the top says what to do next, with a button for it.</P>
                    </Section>

                    <Section id="access" Icon={Terminal} color="text-blue-400" title="kubectl & Terminal">
                        <H4>kubectl from your computer</H4>
                        <P>Click <B>Kubeconfig</B> on the cluster page and use the file with kubectl:</P>
                        <Code>{"kubectl --kubeconfig ./kubeconfig get nodes"}</Code>
                        <Note kind="warn">Keep the file like a password. An admin&apos;s kubeconfig has full access to the cluster; everyone else gets their own, limited to what their role allows there and valid for 24 hours.</Note>
                        <H4>A shell on a node, in the browser</H4>
                        <Steps items={[
                            <>Click <B>Terminal</B> on the cluster page. You see the cluster&apos;s nodes.</>,
                            <>Click <B>Connect</B> next to a node: its own shell opens in a tab. Open several nodes side by side, or use <B>Run on several nodes</B> to send one command to the nodes you tick.</>,
                            <>Access is given for a limited time. <B>Admins</B> get in at once (60 minutes). <B>Operators</B> give a reason and a duration (15 minutes – 2 hours), and an admin approves it under <B>Compliance → Access</B>.</>
                        ]} />
                        <Note>Every terminal session is recorded (what was typed and shown), and admins can replay it. Viewers cannot open the terminal.</Note>
                    </Section>

                    <Section id="scale" Icon={Plus} color="text-blue-400" title="Add Worker Nodes"
                        intro="Click Scale on the cluster page, add the new servers (IP and SSH login) and start. KubeEZ prepares them and joins them to the running cluster; nothing that already runs is touched.">
                    </Section>

                    <Section id="upgrade" Icon={ArrowUpCircle} color="text-emerald-400" title="Upgrade Kubernetes"
                        intro="Click Upgrade on the cluster page. Kubernetes moves one version at a time (for example 1.36 → 1.37), so KubeEZ offers the next version — at its newest patch — and newer patches of the version you run.">
                        <Steps items={[
                            <><B>Safety check</B> (with the KubeEZ Explorer): finds what would break in the new version, such as removed APIs or settings that block draining. Blockers stop the upgrade; only an admin can continue anyway.</>,
                            'Checks: version path, packages, free disk and API health.',
                            <>An automatic <B>snapshot</B> is taken first, so you can go back.</>,
                            'The control plane is upgraded first, then every node. Known problems are fixed on the way, and short hiccups are retried.'
                        ]} />
                        <P><B>New releases find you.</B> Every 12 hours KubeEZ asks upstream (dl.k8s.io) for new Kubernetes versions and patches. A new version appears in the install wizard and under Upgrade as soon as it is released and packaged — no KubeEZ update needed (marked <B>New</B> until KubeEZ ships with it). Each cluster that can move up shows in the <B>✦</B> menu of the top bar, and an alert goes out once per version (Alerts → "New Kubernetes version or patch"). Nothing changes until you click Upgrade.</P>
                        <Note kind="warn">If an upgrade fails, the screen says why and whether the cluster changed. Usually it still runs the old version: click <B>Retry upgrade</B>. If the cluster is broken, restore the <B>Before upgrade (automatic)</B> snapshot in the Backups tab.</Note>
                    </Section>

                    <Section id="resume" Icon={RotateCcw} color="text-sky-400" title="Resume a Failed Install"
                        intro="If an install stops (network drop, a server down, cancelled), you do not start over.">
                        <Steps items={[
                            <>On the cluster page click <B>Resume Installation</B>.</>,
                            'KubeEZ checks what is already done on the servers.',
                            'It continues from the first unfinished step. Joined workers and healthy add-ons are left as they are.'
                        ]} />
                        <Note>A failed add-on does not fail the cluster. Fix it from <B>Add-ons → Manage & logs</B> with <B>Repair</B>.</Note>
                    </Section>

                    <Section id="remove" Icon={X} color="text-rose-400" title="Remove a Cluster"
                        intro="On Clusters, open the ⋯ menu on the cluster's card and click Remove. This removes the cluster from KubeEZ only. The cluster keeps running on your servers, and you can still use it with kubectl.">
                        <P>KubeEZ also deletes what it kept about the cluster (incidents, environments, previews, schedules, freezes, reports, security and backup settings), forgets its servers' SSH host keys, and — in the background — removes the sudo rule it added for a non-root login (<C>/etc/sudoers.d/kubeez-&lt;user&gt;</C>). A server used by another cluster of the workspace keeps both. A server KubeEZ cannot reach keeps its rule; remove it with <C>sudo rm /etc/sudoers.d/kubeez-&lt;user&gt;</C>.</P>
                    </Section>

                    {/* ── Add-ons ─────────────────────────────────────── */}
                    <Section id="addons" Icon={Puzzle} color="text-fuchsia-400" title="Add-on Catalogue"
                        intro="Install add-ons while deploying a cluster, or later from Add-ons → Manage & logs → Install. Web UIs open on the listed port of any node's IP. Logins are under Add-ons → Access & logins.">
                        <Table head={['Add-on', 'What it does', 'Where to open it']} rows={[
                            ['KubeEZ Explorer', 'Full Kubernetes UI inside KubeEZ, upgrade safety check, health score', 'Cluster → Explorer'],
                            ['Nginx Ingress', 'Routes HTTP / HTTPS traffic to your apps', 'Access & logins'],
                            ['Prometheus + Grafana', 'Metrics and ready dashboards, optional Alertmanager', 'Grafana :30000 · Prometheus :30090'],
                            ['Metrics Server', 'CPU and memory per pod and node (kubectl top, autoscaling)', 'Access & logins'],
                            ['Kubernetes Dashboard', 'The official Kubernetes web UI (the Explorer is the modern option)', 'https :30643'],
                            ['cert-manager', 'Automatic TLS certificates', 'In the cluster'],
                            ['Longhorn', 'Replicated storage for volumes; becomes the default storage', 'UI :30080'],
                            ['NFS storage', 'Volumes on your NFS server, also shared between pods', 'Access & logins'],
                            ['Volume snapshots', 'Snapshots of volumes (VolumeSnapshot)', 'kubectl'],
                            ['S3 Object Storage', 'S3-compatible storage with a "backups" bucket and a web UI', 'S3 :30833 · UI :30834'],
                            ['Velero', 'Backups of volume data', 'Backups tab'],
                            ['MetalLB', 'Real IPs from your network for LoadBalancer services', 'Access & logins'],
                            ['ArgoCD', 'GitOps deployments', 'https :30443'],
                            ['Flux CD', 'GitOps; can sync one repository for you', 'Access & logins'],
                            ['Jenkins', 'CI/CD; pipelines run as pods in the cluster', ':30808'],
                            ['Harbor', 'Your own image registry with vulnerability scans; every node trusts it', 'https :30003'],
                            ['Loki logs', 'Logs of every pod, searchable in Grafana', 'Grafana → Explore'],
                            ['Elasticsearch + Kibana', 'Elastic Stack for logs and search', 'Kibana :30561'],
                            ['Fluent Bit · Fluentd', 'Collect and route logs to Elasticsearch or another target', 'Access & logins'],
                            ['HashiCorp Vault', 'Secrets management with injection into pods; KubeEZ unseals it for you', 'UI :30820/ui'],
                            ['External Secrets', 'Brings secrets from Vault, AWS, Azure or GCP into the cluster and keeps them in sync', 'Security tab'],
                            ['Argo Rollouts', 'Canary and blue-green releases', 'Apps → Canary rollouts'],
                            ['KEDA', 'Autoscaling on a schedule, CPU / memory or a metric', 'Apps → Autoscaling'],
                            ['Sealed Secrets', 'Encrypted secrets you can keep in Git', 'Manage & logs'],
                            ['Kyverno · OPA Gatekeeper', 'Policies: no "latest" images, limits required, no privileged pods; report or block', 'Access & logins'],
                            ['Falco', 'Runtime threat detection on every node', 'UI :30282'],
                            ['Trivy Operator', 'Continuous scans for vulnerabilities and misconfigurations', 'Access & logins']
                        ]} />
                        <Note>Viewers see the add-on addresses but never passwords or tokens.</Note>
                        <Note kind="tip">Add-ons that keep data (Elasticsearch, Harbor, Jenkins, Vault) need real storage in production. Install <B>Longhorn</B> or <B>NFS storage</B> first.</Note>
                    </Section>

                    <Section id="addon-settings" Icon={Puzzle} color="text-fuchsia-400" title="Settings & Updates"
                        intro="Every add-on can be customized: in the wizard (Customize), when you install it, or at any time later.">
                        <Table head={['', 'How it works']} rows={[
                            ['Settings', 'A short form with safe defaults (ports, replicas, storage size, retention…). Wrong values are refused with the reason.'],
                            ['Change', <><B>Settings</B> in Manage & logs → change → <B>Preview</B> (shows exactly what changes) → <B>Apply</B>. If the add-on does not come up healthy, the previous working version is put back.</>],
                            ['New versions', <>KubeEZ looks for new add-on versions twice a day. You see an <B>Update</B> badge, the <B>✦</B> menu, and an alert. Nothing updates by itself: open <B>Settings</B>, pick the version and <B>Apply</B>.</>],
                            ['History', 'Every change: who, when, which version, and whether it worked.'],
                            ['Advanced (Pro)', 'Any Helm value as YAML, on top of the form.']
                        ]} />
                        <Note kind="tip">For Kyverno and Gatekeeper, start with <B>Report only</B>, fix what the results show, then switch to <B>Block</B>.</Note>
                        <P><B>When an add-on does not become ready</B>, KubeEZ first reads why from the add-on&apos;s own pods — the pods, the last log lines of the ones not ready, and warning events — and puts that in the job log and the error (“the pod says: …”). Only then is the previous working version put back (or a new install removed), so the reason is not lost with the pods.</P>
                        <P><B>Metrics Server</B> has a setting <B>Verify kubelet certificates</B>. Clusters made with kubeadm (also by KubeEZ) give each kubelet a self-signed certificate, so with the setting on Metrics Server cannot start. KubeEZ checks this before installing and tells you to turn it off; leave it off unless your kubelets have certificates signed by the cluster CA.</P>
                    </Section>

                    <Section id="addon-manage" Icon={Puzzle} color="text-fuchsia-400" title="Health, Logs & Uninstall"
                        intro="Add-ons → Manage & logs shows every add-on's live health (Healthy, Starting, Failing, Not installed). Click an add-on to see its pods and why a pod is stuck.">
                        <Table head={['Button', 'What it does']} rows={[
                            ['Logs', 'Pod logs, the log of a crashed container, and recent events.'],
                            ['Repair', 'Installs again over the existing add-on: fixes broken parts and keeps data, settings and logins.'],
                            ['Reinstall', 'Removes the add-on completely and installs it fresh, with new logins.'],
                            ['Uninstall', 'Removes the add-on and everything it created in the cluster.']
                        ]} />
                        <Note kind="warn">Uninstalling storage add-ons (Longhorn, S3 Object Storage) deletes their data, so you type the name to confirm. Longhorn cannot be removed while a volume still uses it.</Note>
                    </Section>

                    <Section id="explorer" Icon={Compass} color="text-cyan-400" title="KubeEZ Explorer"
                        intro="A complete Kubernetes UI inside KubeEZ. It is installed on new clusters by default; open a cluster and choose Explorer in the sidebar.">
                        <Table head={['View', 'What you get']} rows={[
                            ['Resources', 'Every object, with YAML, events and logs, and filters for problems (crash loops, image pull errors…)'],
                            ['Topology & Timeline', 'How apps, services and ingresses connect, and what changed when'],
                            ['Helm & GitOps', 'Releases, values and rollback; Argo CD / Flux sync status'],
                            ['Checks', 'Best-practice audit and the impact report for the next Kubernetes version']
                        ]} />
                        <P><B>No extra login and no open port:</B> you use it with your KubeEZ account, and your role decides what you can do (Viewer: read-only, Operator: edit, Admin: everything; a cluster rule or a custom role can change it per cluster). A member limited to some namespaces sees only those.</P>
                        <Note>Changes in the Explorer go straight to Kubernetes: two-person approval and change freezes do <B>not</B> stop them. Every change and every pod shell is in the audit trail (who, when, which object). To keep someone from changing things there, give their role <B>View</B> or <B>None</B> under <B>Inside the cluster</B>.</Note>
                        <P>Not installed on an older cluster? Open its Explorer tab and click <B>Install the Explorer</B>. It uses about 200 MB of memory.</P>
                    </Section>

                    <Section id="s3" Icon={Cloud} color="text-cyan-400" title="S3 Object Storage">
                        <Table head={['Port', 'Use it for']} rows={[
                            [':30833 (S3)', 'Apps, aws CLI, rclone, and as the offsite backup target of another cluster. Needs the access key and secret key.'],
                            [':30834 (Web UI)', 'Browse buckets and files in the browser. Login is in Access & logins.']
                        ]} />
                        <Note>Opening :30833 in a browser shows <B>AccessDenied</B>. That is normal: it is the S3 API. Use the Web UI on :30834.</Note>
                        <Code>{"aws --endpoint-url http://<node-ip>:30833 --region us-east-1 s3 ls s3://backups/"}</Code>
                    </Section>

                    {/* ── Apps & Delivery ─────────────────────────────── */}
                    <Section id="apps" Icon={Boxes} color="text-blue-400" title="Helm Apps"
                        intro="Your own apps on a cluster, as Helm releases — not only KubeEZ's add-ons. Open a cluster → Apps.">
                        <Table head={['', '']} rows={[
                            ['Releases', 'Every Helm release with its chart, version, revision, status and environment. Members limited to some namespaces see only theirs.'],
                            ['Install / Upgrade', <>Pick a chart from one of the workspace&apos;s <B>chart repositories</B> (https or oci://), a version and values (YAML). Secrets show as ••••••; leave them so to keep the current value. <B>Preview changes</B> runs a server-side dry run and shows every resource that is added, changed or removed, line by line.</>],
                            ['Assess risk (Pro)', <>A score from 0 to 100 with its reasons: data removed, storage or networking changed, permissions or CRDs changed, scale to 0, a chart major version jump, a protected environment, failed deploys of this app in the last 14 days, open problems in the namespace, vulnerable or unsigned images. The connected AI then explains what could go wrong, what to check and how to undo it. The score never depends on the AI.</>],
                            ['Roll back · Uninstall', 'History of every revision; roll back to any of them. Uninstall is for admins.'],
                            ['Check drift', <>Compares every release with what Helm deployed (<C>helm get manifest</C> against the live objects, a dry run). Shows what was changed by hand (kubectl edit / scale, a deleted Service) line by line; replicas an autoscaler (HPA / KEDA) sets are not drift. <B>Restore</B> applies the deployed revision again. An hourly check alerts when an app drifts.</>]
                        ]} />
                        <H4>Install an app, step by step</H4>
                        <Steps items={[
                            <>An admin adds a <B>chart repository</B> once (Delivery settings → Repositories & keys, e.g. <C>https://stefanprodan.github.io/podinfo</C> or an <C>oci://</C> registry).</>,
                            <>Cluster → <B>Apps → Install an app</B>: pick the repository, the chart (search), the version (newest by default), a release name and a namespace (a new one is created).</>,
                            <>Type the values you want to change (YAML) and click <B>Preview changes</B> — every resource that is added, changed or removed, line by line. Optional (Pro): <B>Assess risk</B>.</>,
                            <><B>Install</B>. A job runs; Helm waits until the pods are ready (<B>Wait up to</B> 10 minutes by default, 1–30). When it is done you see the revision and the chart&apos;s notes (how to open the app).</>,
                            <>Later: <B>Upgrade</B> (the current values are filled in, the repository that has the chart is picked), <B>Roll back</B> to any revision from the history, <B>Uninstall</B> (admins).</>
                        ]} />
                        <Table head={['If a deploy fails', 'What you see']} rows={[
                            ['Pods do not get ready in time', <>KubeEZ reads the pods <B>before</B> undoing anything and says why — &quot;the pod says: web-7d9f (web) keeps crashing: panic: DATABASE_URL is not set&quot;, &quot;ImagePullBackOff — Back-off pulling image …&quot;, &quot;cannot be scheduled: Insufficient memory&quot; — with the pods, their last log lines and warning events under <B>What the pods said</B>. Then the previous revision is put back (a failed new install is removed).</>],
                            ['Release stuck in pending-install / pending-upgrade', 'A Helm operation was cut off; Helm refuses the next one. Open the history and Roll back to the last good revision.'],
                            ['Release failed', 'Upgrade again with fixed values, or roll back to a revision that worked.']
                        ]} />
                        <Note>Releases of KubeEZ <B>add-ons</B> (ingress-nginx, argocd, flux, trivy-operator…) are listed with an <B>add-on</B> badge but cannot be upgraded, rolled back or uninstalled here — use <B>Add-ons → Manage & logs</B>, so their settings, logins and updates stay right.</Note>
                        <Note>Installs and upgrades run as jobs: Helm waits until the pods are ready; a failed one says why and is undone. A <B>protected environment</B> asks a second person first, a <B>change freeze</B> stops changes (admins may override with a reason), and the environment&apos;s CVE and signature policies are checked before Helm changes anything.</Note>
                    </Section>

                    <Section id="delivery-settings" Icon={Layers} color="text-blue-400" title="Environments & Delivery"
                        intro="Sidebar → Delivery settings (four tabs: Environments & freezes · Repositories & keys · CI, previews & chat · Compare & promote): how your team ships apps, for the whole workspace.">
                        <Table head={['', '']} rows={[
                            ['Environments', <>A name for a namespace on a cluster (dev, staging, prod). Per environment: <B>protected</B> (every deploy, rollback and uninstall needs a second person), a <B>CVE gate</B>, a <B>signature policy</B> and <B>auto-rollback</B> (off / suggest / by itself when a deploy breaks its workload within an hour).</>],
                            ['Chart repositories', 'The only places apps may be deployed from. A password is stored encrypted and never shown again.'],
                            ['Change freezes', 'No deploys, rollbacks or GitOps syncs on the clusters they cover, up to 31 days (e.g. "Diwali sale"). Admins may override with a reason, which is recorded.'],
                            ['Compare & promote', <>The same app in two environments: chart version and every value that differs (secrets masked). <B>Promote</B> (Pro) deploys the source&apos;s chart version and the values you pick (image.tag by default) into the target; everything else keeps the target&apos;s own values.</>],
                            ['Registries', 'Registry logins, written as image pull secrets into the namespaces you choose. The signature gate uses them for private registries too.'],
                            ['Signing keys (Pro)', 'cosign public keys the signature gate trusts — see Deploy Guards.'],
                            ['Cost prices', 'The price of a CPU core and a GB of memory per month, for Cost per app.']
                        ]} />
                    </Section>

                    <Section id="gitops" Icon={GitBranch} color="text-emerald-400" title="GitOps"
                        intro="Argo CD and Flux apps of a cluster on one list. Open a cluster → GitOps.">
                        <Table head={['', '']} rows={[
                            ['View & sync', <>Every Argo CD Application and Flux Kustomization / HelmRelease: synced or not, healthy or not, repository, revision and what drifted. <B>Sync now</B> / <B>Refresh</B> asks the tool to do its own job; KubeEZ never edits an app&apos;s spec or prunes. <B>Explain with AI</B> on an app with a problem.</>],
                            ['Alerts (Pro)', 'Checked every 3 minutes: a failed sync, an unhealthy app or one out of sync for 30 minutes becomes an incident and an alert.'],
                            ['New app', <>From a public https Git repository, into one namespace. <B>Argo CD</B>: its own AppProject — only that repository, only that namespace, nothing cluster-wide. <B>Flux</B>: a GitRepository and a Kustomization run as their own ServiceAccount that may only change that namespace; revision = a branch, a full commit SHA or <C>refs/tags/…</C>. Neither prunes while the app runs. <B>Remove</B> deletes the app <B>and everything it deployed</B> (Argo CD / Flux clean up first; the namespace stays) — or, if you choose, only the app, leaving its workloads running.</>],
                            ['Promote by pull request (Pro)', <>Delivery settings → Compare &amp; promote → <B>Promote by pull request</B>: add a <B>GitHub</B>, <B>GitLab</B> or <B>Bitbucket</B> account, then change values in a YAML file (e.g. <C>image.tag</C> in <C>apps/web/prod.yaml</C>). KubeEZ makes a branch and opens a pull request (a merge request on GitLab, sub-groups allowed); Argo CD / Flux deploy it once merged. Comments and layout of the file stay. Self-hosted GitHub Enterprise or GitLab: change the API address. Bitbucket: an access token, or an app password with your user name.</>]
                        ]} />
                        <H4>Deploy an app from Git, step by step</H4>
                        <Steps items={[
                            <>Install <B>Argo CD</B> or <B>Flux</B> (Add-ons), then open the cluster → <B>GitOps</B> → <B>New app</B>.</>,
                            <>Paste the repository address (public https, e.g. <C>https://github.com/GoogleCloudPlatform/microservices-demo</C>) and choose Argo CD or Flux.</>,
                            <>Click <B>Find folders to deploy</B>. For GitHub and GitLab, KubeEZ reads the repository and lists every folder with Kubernetes files (Kustomize, Helm chart, plain YAML), best first, each marked <span className="text-emerald-300">✓ will deploy</span>, <span className="text-amber-200">⚠ deploys with a note</span> or <span className="text-red-300">✗ will fail here</span> — with the reason. Click a folder to use it; its namespace is filled in when the files name one. Other Git hosts: type the folder yourself.</>,
                            <>Pick a namespace (a new one is created) and whether it syncs automatically, then <B>Create</B>. Manual sync: click <B>Sync now</B>.</>,
                            <>Watch the list: <B>Synced</B> + <B>Healthy</B> means it runs. Anything else shows the reason; <B>Explain with AI</B> gives the cause and the fix.</>
                        ]} />
                        <Table head={['Why a folder is marked ✗ or ⚠', 'What to do']} rows={[
                            ['skaffold.yaml / docker-compose files (not Kubernetes)', 'Pick another folder (for example kubernetes-manifests or kustomize/base).'],
                            ['Kustomize component, library chart', 'It is a building block, not an app: pick the folder that uses it.'],
                            ['Cluster-wide objects (Namespace, ClusterRole, CRDs) or ResourceQuota', 'Apps made here are locked to one namespace and may not create them. Use a folder without them, or install those objects once by hand.'],
                            ['Objects for several namespaces', 'Apps made here deploy into one namespace — pick a folder for one.'],
                            ['Helm chart with Flux', 'Choose Argo CD for a chart folder.'],
                            ['⚠ Needs custom resources (Istio, cert-manager…)', 'Install that add-on first, or the sync fails.'],
                            ['⚠ LoadBalancer Service', 'Deploys, but stays Progressing until the Service gets an external IP: install MetalLB (Add-ons), or open the app with kubectl port-forward.']
                        ]} />
                        <Table head={['App shows', 'Meaning']} rows={[
                            ['Synced · Healthy', 'Git and the cluster match, and everything runs.'],
                            ['OutOfSync', 'Git has changes that are not applied yet: Sync now (or wait for the automatic sync).'],
                            ['Progressing', 'Still starting — or waiting for something, e.g. an external IP for a LoadBalancer Service. The reason is shown.'],
                            ['Degraded', 'Something deployed but does not run (crash, image pull error) — the failing resource and why are shown.'],
                            ['Failed', 'Argo CD / Flux could not build or apply it (e.g. "app path does not exist", a YAML error), with its message — also while it keeps retrying.']
                        ]} />
                        <Note>An app made with <B>New app</B> lives in KubeEZ, not in your Git repository. To change its repository, folder, revision or namespace: <B>Remove</B> it and create it again (Find folders shows what works).</Note>
                    </Section>

                    <Section id="ci" Icon={Rocket} color="text-rose-400" title="CI Webhook & Previews"
                        intro="Deploy from your pipeline (GitHub Actions, GitLab CI, Jenkins) without giving it a cluster login.">
                        <P>Delivery settings → CI, previews &amp; chat → <B>Deploy tokens</B> (admins, Pro): a token deploys exactly one release (cluster, namespace, chart, repository) and may change only the values you list. It is shown once, stored as a hash, expires (30–365 days) and can be revoked. Protected environments, freezes, the CVE gate and the signature policy still apply — a token never overrides them.</P>
                        <Code>{`curl -fsS -X POST https://<your-kubeez>/api/hooks/deploy \\
  -H "Authorization: Bearer $KUBEEZ_TOKEN" -H "Content-Type: application/json" \\
  -d '{"set": {"image.tag": "'"$GIT_SHA"'"}, "commit": {"sha": "'"$GIT_SHA"'", "time": "'"$(git log -1 --format=%cI)"'"}}'`}</Code>
                        <P>The <C>commit</C> is optional: with it, the deploy counts for the DORA <B>lead time for changes</B> (commit → running). <C>GET /api/hooks/jobs/&lt;id&gt;</C> with the same token follows the job.</P>
                        <H4>Preview environments (Pro)</H4>
                        <P>A short-lived copy of an app for one pull request or branch, in its own namespace (<C>web-pr-42</C>): the chart and version of the release it copies, its values plus what you change. It removes itself when it expires (default 72 hours, up to 14 days) — the whole namespace goes. KubeEZ deletes only namespaces it created for a preview. Start one under Delivery settings → CI, previews &amp; chat → <B>Preview environments</B>, or from CI with a token made with <B>Previews too</B>:</P>
                        <Code>{`curl -fsS -X POST https://<your-kubeez>/api/hooks/preview -H "Authorization: Bearer $KUBEEZ_TOKEN" \\
  -H "Content-Type: application/json" -d '{"pr": 42, "set": {"image.tag": "'"$GIT_SHA"'"}, "ttlHours": 72}'
# when the pull request is closed:
curl -fsS -X DELETE https://<your-kubeez>/api/hooks/preview -H "Authorization: Bearer $KUBEEZ_TOKEN" \\
  -H "Content-Type: application/json" -d '{"pr": 42}'`}</Code>
                    </Section>

                    <Section id="chat-deploy" Icon={Bot} color="text-violet-400" title="Deploy from Chat"
                        intro="Let a Slack or Telegram ChatOps channel deploy an app — only what an admin allowed for that chat (Pro).">
                        <Steps items={[
                            <>An admin turns ChatOps on for the channel (AI settings), then allows an app under Delivery settings → CI, previews &amp; chat → <B>Deploy from chat</B>: the channel, a non-protected environment, the release, its repository, the value it sets (image.tag) and, optionally, which chat users may do it.</>,
                            <>In the chat: <C>deploy web 1.4.2 to staging</C> (or <C>web 1.4.2 staging pe deploy karo</C>; in Telegram groups <C>/deploy web 1.4.2 staging</C>). KubeEZ repeats what it will do and gives a code.</>,
                            <>The same person replies <C>confirm 4821</C> within 5 minutes (or <C>cancel</C>). The deploy runs, and the result is posted in the chat when it finishes.</>
                        ]} />
                        <P><C>deploy list</C> shows what the chat may deploy. Only the one value changes; the chart version stays the one that runs. Protected environments and change freezes always refuse; the CVE gate and signature policy apply; every deploy is in the audit trail. This works without an AI; questions such as “how to deploy nginx” still go to the AI.</P>
                    </Section>

                    <Section id="guards" Icon={ShieldCheck} color="text-emerald-400" title="Deploy Guards"
                        intro="Checks that run before Helm changes anything — on every deploy path: the Apps tab, the CI webhook, previews, promotions and chat.">
                        <Table head={['', '']} rows={[
                            ['CVE gate (Pro)', 'Per environment: warn or block when an image of the deploy has critical (or high) vulnerabilities in the Trivy Operator\'s reports. An image Trivy has not scanned yet is listed, never blocked.'],
                            ['Signature gate (Pro)', <>Per environment: warn or block images that are not signed with <B>cosign</B> by one of the workspace&apos;s <B>signing keys</B> (Delivery settings → Repositories & keys: paste <C>cosign.pub</C>). KubeEZ reads the signature from the registry itself and verifies it with the key — key-based signing only (no keyless / Fulcio, no transparency log). With <B>block</B>, an image that cannot be checked (registry not reachable) counts as unsigned, and with no keys every image fails.</>],
                            ['Override', 'A blocked deploy can be pushed through only by an admin, with a reason that is recorded in the audit trail.'],
                            ['Deploy risk (Pro)', 'The risk score and AI review in the deploy dialog — see Helm Apps.']
                        ]} />
                        <P>The preview of a deploy shows both gates: every image with ✓ / ✗, why, and what will be blocked.</P>
                    </Section>

                    <Section id="operations" Icon={Activity} color="text-sky-400" title="Day-2 Operations"
                        intro="In a cluster's Apps tab, below the releases.">
                        <Table head={['', '']} rows={[
                            ['Hibernate / Wake', 'Scale every Deployment and StatefulSet of a namespace to 0 (dev at night, a paused project) and back to exactly what it was. Protected environments need a second person; system namespaces are for admins.'],
                            ['Scheduled hibernate (Pro)', 'A namespace sleeps and wakes on a clock, e.g. dev 21:00 → 09:00 on weekdays, in your time zone. Skipped (with an alert) during a change freeze.'],
                            ['Debug containers', 'Add an ephemeral busybox or netshoot container to a running pod — also needs terminal access.'],
                            ['Canary rollouts (Pro)', 'Argo Rollouts (add-on): see canary / blue-green steps, then promote, promote fully, abort or retry.'],
                            ['Autoscaling (Pro)', 'KEDA (add-on): a wizard for ScaledObjects on a schedule, CPU / memory or a Prometheus query.']
                        ]} />
                    </Section>

                    <Section id="security-scans" Icon={Shield} color="text-red-400" title="Security Scans"
                        intro="Open a cluster → Security. One page that tells you whether your cluster is being scanned, what is vulnerable or badly configured, and exactly what to change to fix it.">
                        <H4>How it works</H4>
                        <P>The scanning is done inside your cluster by the <B>Trivy Operator</B> add-on; KubeEZ reads its reports and turns them into a dashboard. Nothing is sent outside your cluster, and the page only reads.</P>
                        <Table head={['What is checked', 'Examples', 'When']} rows={[
                            ['Image vulnerabilities (CVEs)', 'nginx:1.25 has CVE-2026-xxxx in zlib, fixed in 1.2.13', 'A new image within minutes; every image again every 24 hours (new CVEs are published every day)'],
                            ['Misconfigurations', 'Container runs as root, privileged mode, no CPU / memory limits, writable root file system', 'When a workload is created or changed'],
                            ['RBAC risks', 'A Role that can read every Secret, wildcard (*) permissions, pods/exec', 'When a Role or ClusterRole changes'],
                            ['Secrets in images', 'A password, API key or private key baked into an image', 'With the image scan']
                        ]} />
                        <H4>Set it up (once)</H4>
                        <Steps items={[
                            <>Cluster → <B>Add-ons → Manage & logs → Install → Trivy Operator</B>. Keep the defaults, or open its settings: which scans to run, from which severity to report, and <B>Scans at the same time</B> (use 1 on a small cluster — each scan is a short-lived pod).</>,
                            <>Wait 10–20 minutes for the first scans, then open <B>Security</B>.</>,
                            <>Optional (Pro): turn on <B>New CVE alerts</B> (Alerts) to be told when a fixable critical CVE appears in a running image, and a <B>CVE gate</B> per environment (Delivery settings) to warn or block deploys of vulnerable images.</>
                        ]} />
                        <H4>1. Is the scanner working?</H4>
                        <P>The box at the top of the page answers that before anything else — so “0 vulnerabilities” never means “not scanned”.</P>
                        <Table head={['The box says', 'Meaning', 'What to do']} rows={[
                            [<span key="g" className="text-emerald-300">Scanner is working</span>, 'Trivy Operator is running; you see its version, scans running / waiting / failed and when the newest image was scanned.', 'Nothing.'],
                            [<span key="n" className="text-red-300">Scanner not installed</span>, 'There is no Trivy Operator on the cluster.', 'Install it (above).'],
                            [<span key="s" className="text-red-300">Scanner is not working — not running</span>, 'The operator was removed or has no ready pod. What you see is from its last scans and is no longer updated.', <><B>Open Add-ons</B> → Trivy Operator → <B>Repair</B>.</>],
                            [<span key="k" className="text-red-300">Scan pods could not start</span>, 'The nodes have no free CPU / memory for the scan pods, or they cannot pull the vulnerability database.', 'Free resources or set Scans at the same time to 1; check that the nodes reach ghcr.io / mirror.gcr.io.'],
                            [<span key="o" className="text-amber-200">Results may be out of date</span>, 'Older results exist, but new scans are stuck.', 'Same as above.'],
                            [<span key="st" className="text-amber-200">Scanning has stopped</span>, 'Only a few of the running images were scanned and nothing has scanned for 30+ minutes. Trivy does not retry scans that failed earlier (for example before you changed a setting).', <><B>Open Add-ons</B> → Trivy Operator → <B>Repair</B>: it restarts the operator, which goes through every workload again. (Applying Trivy settings restarts it too.)</>],
                            [<span key="d" className="text-red-300">Image scans are failing: cannot download the vulnerability database</span>, 'Every scan pod downloads Trivy’s CVE database (from mirror.gcr.io by default). The nodes cannot reach it — a firewall, a proxy or TLS inspection ("tls: internal error", "i/o timeout").', <>Let the nodes reach it over HTTPS, or Add-ons → Trivy Operator → Settings → <B>Vulnerability database from</B>: <B>ghcr.io</B> or <B>your own registry</B> (a mirror that holds aquasec/trivy-db:2 and aquasec/trivy-java-db:1).</>]
                        ]} />
                        <H4>On-premises networks: proxy, company CA, firewalls, air-gapped</H4>
                        <P>Image scans need Trivy&apos;s CVE database (138 MB, updated every few hours). By default KubeEZ runs its own <B>database server</B> in the cluster (<C>kubeez-trivy-db</C>): it alone downloads the database and keeps it current, and the scans ask it — so one place needs the way out, and that place understands your network. Set it under Add-ons → Trivy Operator → Settings → <B>Database &amp; network</B>:</P>
                        <Table head={['Your network', 'Setting']} rows={[
                            ['Internet only through a proxy', <><B>HTTPS proxy</B> (and <B>No proxy for</B> your own domains).</>],
                            ['A firewall / proxy inspects HTTPS with your company certificate ("x509: certificate signed by unknown authority")', <><B>Company CA certificate</B> — paste the PEM; it is trusted on top of the public ones.</>],
                            ['A firewall breaks the newer TLS handshake ("remote error: tls: internal error", while curl on a node works)', <><B>Classic TLS handshake</B> — turns off the post-quantum key share those firewalls drop.</>],
                            ['Nodes reach the internet, pods do not (pod network, NAT, MTU)', <><B>Download from the node&apos;s network</B>.</>],
                            ['A registry of your own', <><B>KubeEZ database server, from your registry</B> — copy it there with <C>oras copy ghcr.io/aquasecurity/trivy-db:2 &lt;registry&gt;/aquasec/trivy-db:2</C> (and trivy-java-db:1).</>],
                            ['The cluster cannot reach the registries at all — every test fails with “TLS broken off” (a firewall breaking TLS 1.3), but it reaches KubeEZ', <><B>KubeEZ database server, delivered by KubeEZ</B>: KubeEZ downloads the database from its own network (checking its digest), keeps a copy, and the cluster loads it from KubeEZ every 12 hours over TLS 1.2. Needs <C>KUBEEZ_PUBLIC_URL</C>.</>],
                            ['No internet at all (air-gapped)', <><B>KubeEZ database server, from a file</B>: put <C>db.tar.gz</C> (from <C>oras pull ghcr.io/aquasecurity/trivy-db:2</C> on any machine with internet) on a web server or bucket in your network and give its URL. Replace the file every day or two and Repair to load it. (The Java index for JAR files is skipped in this mode.)</>]
                        ]} />
                        <H4>Test the network — KubeEZ finds the setting for you</H4>
                        <Steps items={[
                            <>Security → <B>Test the network</B> (operators and admins). Optionally add a proxy, a company CA, your registry or a database file to try.</>,
                            'Two short-lived pods — one on the pod network, one on the node network — try mirror.gcr.io and ghcr.io (and yours) with the normal and the classic TLS handshake, with the same Trivy the scans use. Nothing is downloaded; it takes 1–5 minutes.',
                            <>A table shows what works (✓) and why the rest fails (TLS broken off, certificate not trusted, proxy refused, name not found, no answer), and KubeEZ recommends the settings — e.g. “Use the KubeEZ database server, from mirror.gcr.io, with the classic TLS handshake”. <B>Apply these Trivy settings</B> applies them; the server downloads the database and every workload is scanned again.</>
                        ]} />
                        <Note>The scanner box shows the database server too: <B>not ready</B> with the reason from its log (e.g. the download error), so you never wonder why nothing is scanned.</Note>
                        <P>Under it you also see which scanners are on (● has reports, ○ switched off) and from which severity Trivy reports. The <B>Images scanned</B> card says how many of the images that run now were scanned (e.g. 12 of 38) — far fewer than run means the scans are not keeping up or are failing.</P>
                        <H4>Scan now</H4>
                        <P>Scans run by themselves: a new or changed workload within minutes, every image again every 24 hours. <B>Scan now</B> (operators and admins) starts a round yourself — after you fixed something, or to retry failed scans. Choose the whole cluster or one namespace; KubeEZ removes the current reports there and the old scan jobs, and restarts the Trivy Operator, which then scans everything again. The page reads the results every 30 seconds for 15 minutes; the old results are gone until the new ones arrive (5–15 minutes), so download a CSV / PDF first if you need them. Members limited to some namespaces scan one of theirs. A second Scan now within 2 minutes is refused.</P>
                        <Note>The <B>How it works</B> box at the top of the Security page explains all of this in short — it stays closed once you close it.</Note>
                        <H4>Scan progress — live</H4>
                        <P>Under Scan now, <B>Scan progress</B> shows what the scanner is doing: a bar with <B>X of Y workloads scanned</B>, then every scan job — <B>Scanning</B> (with a spinner), <B>Queued</B> (waiting for a free slot: at most "Scans at the same time" run at once) or <B>Failed</B> — with its workload, node, how long it runs and why it waits or failed (e.g. "Insufficient memory", ImagePullBackOff). <B>Not scanned yet</B> lists the workloads without a report, and <B>Finished in the last 3 hours</B> each result with its critical / high count and images. It refreshes every 5 seconds while scans run (and for 15 minutes after Scan now), every minute otherwise.</P>
                        <H4>Downloads</H4>
                        <Table head={['File', 'What is in it', 'Plan']} rows={[
                            [<B>Excel workbook (.xlsx)</B>, 'Sheets Summary (totals, scanner state, change in 7 days, what each sheet holds), Fix first, Vulnerabilities, Images, Misconfigurations, RBAC, Secrets — worst first, severity in colour, header frozen with filters.', 'Free'],
                            [<B>CSV per list</B>, 'One list per file with every column, worst first — for tickets and other tools.', 'Free'],
                            [<B>PDF per list</B>, 'Vulnerabilities, Images, Misconfigurations, RBAC, Secrets — and Compliance — each as a printable table, worst first, severity in colour.', 'Pro'],
                            [<B>PDF report</B>, 'Cover with totals, severity bar, change in 7 days and contents with page numbers; numbered sections with every critical / high finding and its fix; tables keep their header across pages.', 'Pro']
                        ]} />
                        <Note>Every download is read from the cluster when you click, with <B>every severity</B> (critical, high, medium, low) — the page itself lists critical / high one by one to stay fast.</Note>
                        <Note>A workload under <B>Not scanned yet</B> that stays there was skipped or its scan failed — the Trivy Operator never retries it by itself. Click <B>Scan this namespace</B> next to it; if it then shows Failed, the Why column says why.</Note>
                        <H4>Trend</H4>
                        <P>Critical and high CVEs per day for 30, 90 or 365 days (hover for the day's numbers, or switch to the table), and the change in the last 7 and 30 days — green when they go down. KubeEZ records one point a day by itself (hourly check, and every read of the page); the first line appears after two days. Not shown to members limited to some namespaces (it covers the whole cluster).</P>
                        <H4>Kubernetes compliance (Pro)</H4>
                        <P>The Trivy Operator's own reports, every 6 hours: <B>NSA / CISA hardening</B>, <B>Pod Security Standards</B> baseline and restricted, and <B>CIS</B>. A score per framework; open one to see each control, its severity and how many checks fail (CSV download). The failing workloads are in the Misconfigurations and RBAC views with their fixes. Audits with evidence (ISO, CERT-In, CIS via kube-bench) stay on the Compliance page.</P>
                        <H4>Vulnerable image policy (Pro, needs Kyverno)</H4>
                        <Steps items={[
                            'Install the Kyverno policies add-on (Add-ons → Security).',
                            <>Security → <B>Vulnerable image policy</B>: Mode <B>Audit</B> (report only — start here) or <B>Enforce</B> (refuse), images with critical (or critical and high) vulnerabilities, only when a fixed version exists (recommended), and images you accept anyway.</>,
                            <><B>Save and apply</B>: KubeEZ writes a Kyverno ValidatingPolicy listing the images Trivy found, and refreshes that list every hour.</>
                        ]} />
                        <Note>What already runs is never broken: pods created by a Deployment / StatefulSet / DaemonSet are not checked (restarts and scaling keep working), and an update that keeps an image the workload already had passes — only a <B>newly introduced</B> vulnerable image is reported or refused. kube-system, kyverno and trivy-system are never checked. A brand-new image is known once it has been scanned (minutes after its first run); for a check before deploying use the CVE deploy gate of an environment.</Note>
                        <H4>Weekly security report (Pro)</H4>
                        <P>Switch it on, choose the weekday and hour (server time — shown next to it), Save. Every week the alert channels (Workspace → Alerts) get the totals, the change in 7 days, the 5 images to fix first with their package fix, the compliance scores, the image policy and any scanner problem. <B>Send one now</B> sends it at once to check your channels. The event is "Weekly security report" in the alert rules.</P>
                        <H4>2. The summary</H4>
                        <P>Seven cards — Critical CVEs, High CVEs, CVEs with a fix, images scanned, misconfigured workloads, risky roles, images with secrets — and three bars showing critical / high / medium / low. Click a card to open its list.</P>
                        <H4>3. Find and fix</H4>
                        <Table head={['View', 'Use it to']} rows={[
                            [<B key="f">Fix first</B>, <>Start here. The image updates that remove the most critical and high CVEs, best first, each with the package upgrades (<C>golang.org/x/net 0.20.0 → 0.33.0</C>) and the workloads that run the image. One updated image fixes every workload that uses it.</>],
                            ['Workloads', 'Everything about one Deployment / StatefulSet / DaemonSet: its CVEs with the fixed version, its failed checks with the fix. Worst first.'],
                            ['Images', 'One image, every workload that runs it, and the package versions that fix it.'],
                            ['CVEs', 'One row per CVE: severity, score, package, fixed version, how many workloads; the CVE id links to its advisory (NVD / GitHub).'],
                            ['Misconfigurations', 'Each failed critical / high check, with Trivy’s fix (for example “set securityContext.readOnlyRootFilesystem: true”).'],
                            ['RBAC', 'Roles and ClusterRoles that give too much, with what to remove.'],
                            ['Secrets', 'Images with passwords or keys inside: which workload and how many. KubeEZ never reads the secret itself.']
                        ]} />
                        <P><B>Search</B> finds a workload, image, CVE, package or check; <B>Only with a fix</B> hides what cannot be fixed yet.</P>
                        <H4>How to fix each kind</H4>
                        <Table head={['Finding', 'Fix']} rows={[
                            ['Vulnerable image', 'Use a newer tag of the image that has the fixed package versions (your own images: rebuild on an updated base image, e.g. a newer alpine / debian / distroless). Deploy it — Trivy scans the new image within minutes and the finding disappears.'],
                            ['No fix yet', 'Nothing to upgrade to today. Check again later (Only with a fix hides them), or use another image.'],
                            ['Misconfiguration', 'Change the workload (Helm values or manifest) as the fix says — e.g. runAsNonRoot, resource limits, readOnlyRootFilesystem.'],
                            ['RBAC risk', 'Narrow the Role to the resources and verbs the app needs; avoid * and access to secrets.'],
                            ['Secret in an image', 'Remove it from the image, rotate the password / key, and pass it as a Kubernetes Secret instead.']
                        ]} />
                        <H4>4. Download a report</H4>
                        <P><B>Download</B> (top right of the page): Excel, CSV or PDF — what each file holds is listed under Downloads above.</P>
                        <Note>A member limited to some namespaces sees — and downloads — only those namespaces. Every download is recorded in the audit trail.</Note>
                        <Note kind="tip">A routine that works: once a week open <B>Fix first</B>, update the top images, then download the PDF as evidence. With New CVE alerts (Pro) you hear about urgent ones in between.</Note>
                    </Section>

                    <Section id="insight" Icon={Shield} color="text-amber-400" title="Certificates & Metrics"
                        intro="Read-only views per cluster, each in its own tab.">
                        <Table head={['Tab', 'What you find there']} rows={[
                            ['Security', <>Vulnerabilities, misconfigurations, RBAC risks and secrets in images, with fixes and downloads — see <button onClick={() => go('security-scans')} className="text-blue-400 hover:underline">Security Scans</button>. External Secrets (Pro): sync status of each ExternalSecret, Sync now.</>],
                            ['Certificates', <>From cert-manager (add-on): every certificate with days left, renewal date and issuer, worst first (expired, failing, expiring within 14 days); the issuers; ACME challenges that are stuck, with the reason. <B>Renew now</B> asks cert-manager to issue a certificate again (permission <C>cert:renew</C>: admins and operators; it can need two people). Certificate alerts (Pro) every 6 hours: failing, expired, or 14 / 7 / 3 / 1 days before expiry.</>],
                            ['Delivery metrics', <>DORA metrics over 7, 14 or 30 days: deployment frequency, change failure rate, failed deployment recovery time and <B>lead time for changes</B> (from deploys whose CI sent the commit), each graded Elite / High / Medium / Low, with a daily chart and the failed rollouts.</>],
                            ['Apps → Metrics', 'CPU, memory, restarts and network per workload from Prometheus.'],
                            ['Apps → Cost', 'Monthly cost of each namespace and app from its CPU / memory requests, and the money left idle.']
                        ]} />
                    </Section>

                    <Section id="features" Icon={ToggleLeft} color="text-slate-300" title="Features & Plans"
                        intro="The server decides which features exist; the plan decides who may use them.">
                        <P>Whoever runs the KubeEZ server decides which features are available (<C>KUBEEZ_FEATURES=&quot;gitops=on,helmApps=off&quot;</C> and <C>KUBEEZ_FEATURES_DEFAULT=on|off</C>, or <B>Platform → Server features</B> for the Super Admin). Everything is on unless the server turns it off. A feature that is off disappears from the pages and its background checks stop. Workspaces do not switch features themselves.</P>
                        <P>Free workspaces see every feature; the ones in the Pro plan ask to upgrade. Free includes the GitOps view and sync, Security, Certificates, DORA, Helm apps, app metrics, cost per app and Hibernate / Wake. <B>Pro and Enterprise include every feature</B> — Enterprise differs only in quantities (clusters, nodes, members).</P>
                    </Section>

                    {/* ── Backups ─────────────────────────────────────── */}
                    <Section id="etcd" Icon={DatabaseBackup} color="text-cyan-400" title="Cluster Snapshots"
                        intro="A snapshot saves the whole cluster state (apps, services, settings, secrets) so you can go back to it. Find them in the cluster's Backups tab.">
                        <Table head={['', '']} rows={[
                            ['When', <><B>Backup Now</B>, plus automatically before every upgrade and every restore. There is no daily snapshot: take one before risky changes.</>],
                            ['Checked', <>Every snapshot is verified (etcd integrity + a checksum) when it is taken; <B>Verify</B> checks it again any time, and a restore refuses a file that changed.</>],
                            ['Kept', '45 days on the control-plane, and in offsite storage when connected. The newest one is always kept.'],
                            ['Names', <>The kind and the time it was taken, in the control-plane server&apos;s own time zone with its UTC offset — <C>etcd-manual-20261129-210540-UTC0530.db</C> on a server set to IST, <C>…-073540-UTC-0800.db</C> on one set to UTC-8. The page shows every time in <B>your</B> time zone, with the zone named.</>],
                            ['Where', <>On the first control-plane in <C>/var/lib/etcd-backup</C>. Snapshots that exist only offsite are listed too; <B>Download from offsite</B> brings one back to the control-plane to verify and restore it.</>]
                        ]} />
                        <H4>Take and check a snapshot</H4>
                        <Steps items={[
                            <>Backups tab → <B>Backup Now</B>. A job takes the snapshot, verifies it and, with offsite storage connected, uploads an encrypted copy. One operation runs per cluster at a time.</>,
                            <>Pick a snapshot in the list or on the timeline → <B>Verify</B> (checksum and etcd&apos;s own check), or <B>Restore…</B>, whose first step is a read-only preview of what would be removed, brought back and changed back.</>
                        ]} />
                        <H4>Restore</H4>
                        <Steps items={[
                            <><B>Preview</B>: see what will be removed, what comes back, and what is changed back. Nothing is touched yet.</>,
                            <><B>Confirm</B> by typing the cluster name.</>,
                            'KubeEZ takes a safety snapshot of the current state, then restores. You can close the page; the log keeps running.',
                            <>If the cluster does not come back, it is rolled back automatically. When it is done, <B>Undo this restore</B> returns to the state from just before.</>
                        ]} />
                        <Note kind="warn">A restore brings back the cluster <B>state</B>, not the files inside volumes (use Volume Backups for those) and not the Kubernetes version.</Note>
                    </Section>

                    <Section id="volume-backups" Icon={HardDrive} color="text-violet-400" title="Volume Backups"
                        intro="Snapshots do not include the data inside volumes, such as databases and uploads. Volume Backups copy that data, together with the namespace's objects, to S3-compatible storage (with Velero).">
                        <Steps items={[
                            <>Backups tab → <B>Volume Backups</B>: use the offsite storage or enter separate storage.</>,
                            <><B>Save &amp; install Velero</B>. KubeEZ installs it and checks it can reach the storage.</>,
                            <><B>Back up</B> chosen namespaces any time, and turn on <B>automatic backups</B> (daily by default, kept 30 days).</>
                        ]} />
                        <Table head={['Restore option', 'What happens']} rows={[
                            ['Bring back what is missing', 'Deleted apps come back with their data; nothing existing is touched.'],
                            ['Restore as a copy', 'Into new namespaces next to the original, to compare or pick single files.'],
                            ['Replace', 'Deletes the chosen namespaces and restores them from the backup (typed confirmation).']
                        ]} />
                    </Section>

                    <Section id="offsite" Icon={Cloud} color="text-indigo-400" title="Offsite Backups"
                        intro="A copy of every snapshot outside the cluster, so it survives losing the server. Connect it in Backups → Offsite Backup.">
                        <Table head={['Storage', 'Endpoint', 'Region']} rows={[
                            ['AWS S3', 'filled in for you', 'your bucket region, e.g. ap-south-1'],
                            ['MinIO / S3 Object Storage', 'http(s)://<server>:<port>', 'us-east-1'],
                            ['Cloudflare R2', 'https://<account-id>.r2.cloudflarestorage.com', 'auto'],
                            ['Backblaze B2 / Wasabi', 'the provider S3 address', 'the provider region']
                        ]} />
                        <Steps items={[
                            'Create a bucket and an access key that can read, write, list and delete in it.',
                            <>Enter endpoint, bucket and keys → <B>Test & Connect</B>.</>,
                            <><B>Download the recovery key</B>. Backups are encrypted with it (AES-256). Without it, a backup cannot be opened if KubeEZ itself is lost, so keep it somewhere safe.</>,
                            <>New snapshots are copied automatically; <B>Sync now</B> copies any time.</>
                        ]} />
                        <Note kind="warn">The upload runs <B>from the control-plane server</B>, not from KubeEZ: that server must reach the storage address. If it cannot, the Backups tab says “This node cannot reach …” and every Backup Now warns “Offsite upload failed” — the snapshot itself is still taken and kept on the control-plane. Fix the address, port or firewall and click <B>Test</B>.</Note>
                        <Note>You can use your own encryption key, or switch to a new one, under <B>Offsite → Encryption key</B>. Older backups still open.</Note>
                        <Note kind="warn">Storage on a server of the same cluster is not offsite. Use another cluster, another server or a cloud bucket.</Note>
                        <P>Open a backup by hand with the recovery key:</P>
                        <Code>{"openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:<RECOVERY-KEY> -in <file>.tar.gz.enc | tar xz"}</Code>
                    </Section>

                    <Section id="recovery" Icon={LifeBuoy} color="text-sky-400" title="Disaster Recovery"
                        intro="If the control-plane server itself is lost (dead disk, deleted VM), KubeEZ rebuilds it from an offsite backup. The cluster keeps its identity, so workers and kubeconfigs keep working.">
                        <Steps items={[
                            <>Start a fresh Linux server with the <B>same IP</B> and SSH login as the lost one.</>,
                            <>Backups tab → <B>Control-plane machine lost? → Recover</B>, pick a backup and type the cluster name.</>,
                            'KubeEZ installs Kubernetes on it and restores the cluster from the backup. Workers reconnect by themselves.'
                        ]} />
                    </Section>

                    <Section id="config-backups" Icon={Shield} color="text-amber-400" title="KubeEZ Config Backups"
                        intro="Settings → Config backups (admins, Pro) saves KubeEZ's records of the clusters you added — connections and settings — every day, encrypted, with one-click restore.">
                        <P>A backup belongs to the person who added the clusters: the page says whose clusters each one holds. It restores KubeEZ&apos;s records, not what runs in a cluster — for that, use Cluster Snapshots and Volume Backups.</P>
                    </Section>

                    {/* ── Operations ──────────────────────────────────── */}
                    <Section id="healing" Icon={HeartPulse} color="text-rose-400" title="Auto-Healing & Incidents"
                        intro="KubeEZ checks every running cluster every 1–2 minutes. Common problems are fixed automatically; for the rest you get the evidence and what to check. Everything is listed under Incidents.">
                        <Table head={['Problem', 'What KubeEZ does']} rows={[
                            ['Node down', 'Restarts the container runtime and kubelet, then checks the node is back.'],
                            ['Disk or memory full', 'Frees space safely (old images, stopped containers, old logs) and alerts before a disk is full.'],
                            ['Control plane down', 'Restarts it and checks the cluster API answers again.'],
                            ['Certificates expiring', 'Alerts 30 days ahead; Run fix now renews them.'],
                            ['Pod crash loop', 'Saves the last logs, then lets its controller start a fresh pod.'],
                            ['Out of memory, image pull error, pending pods', 'Explains the cause: memory limit, registry error, or why it cannot be scheduled.'],
                            ['Cluster unreachable', 'Raises a critical incident, which clears itself when the connection is back.']
                        ]} />
                        <P>Each incident shows a timeline (found, each fix attempt, result), the evidence and a suggestion. A fix is tried up to 3 times, then it needs a person.</P>
                        <P><B>You decide:</B> admins choose per problem type <i>Fix automatically</i>, <i>Alert only</i> or <i>Off</i>. Operators can acknowledge, run a fix, mute an incident for 24 h, or put a cluster in <B>maintenance</B> (no checks or alerts for 1–24 h).</P>
                    </Section>

                    <Section id="alerts" Icon={Bell} color="text-amber-400" title="Alerts"
                        intro="Be told when something needs you: on Telegram, Slack, Microsoft Teams, WhatsApp, email or your own webhook. Set them up under Alerts (admins).">
                        <Table head={['Channel', 'What you need']} rows={[
                            ['Telegram', <>A bot from <B>@BotFather</B> (its token) and the chat ID. Add the bot to the group first.</>],
                            ['Slack', <>An <B>Incoming Webhook</B> URL.</>],
                            ['Microsoft Teams', <>A <B>Workflows</B> webhook: in the channel, ⋯ → Workflows → &quot;Post to a channel when a webhook request is received&quot;.</>],
                            ['WhatsApp', 'A Twilio account: Account SID, Auth Token, sender and the number to alert.'],
                            ['Email', 'One or more email addresses.'],
                            ['Webhook', 'Any https URL; KubeEZ sends a JSON event.']
                        ]} />
                        <Table head={['You are told when', '']} rows={[
                            ['Incidents', 'A problem is found, and when it is fixed.'],
                            ['Backups', 'A snapshot, offsite copy or config backup failed; a restore finished.'],
                            ['Jobs', 'A cluster is ready, nodes were added, an add-on was installed, an upgrade finished, or a job failed (with the reason).'],
                            ['Gateway Agent', 'An agent went offline, and when it is back.'],
                            ['Add-ons & compliance', 'A new add-on version is out; a compliance control got worse; someone asks for terminal access.']
                        ]} />
                        <P>Each channel has a <B>Test</B> button. On Pro you can also set quiet hours (critical alerts still go out), turn single alert types off, send only some clusters or severities to a channel, and <B>escalate</B> critical incidents nobody acknowledged. Telegram alerts have buttons (Acknowledge, Mute, Fix now); other channels get the same as links.</P>
                    </Section>

                    <Section id="compliance" Icon={ShieldCheck} color="text-emerald-400" title="Compliance & Audit"
                        intro="A live check of a cluster against CERT-In Directions 2022, the DPDP Act 2023 & Rules 2025, ISO/IEC 27001:2022 and the CIS Kubernetes Benchmark. A scan only reads, and takes 1–5 minutes.">
                        <Table head={['', 'What it gives you']} rows={[
                            ['Controls', '32 checks: time sync, audit logs and retention, backups and restore tests, encryption, certificates, accounts and admins, SSH hardening, image vulnerabilities, OS updates, CIS benchmark, policies and more.'],
                            ['Score', 'A score overall and per framework, with each finding marked Pass, Partial, Fail, To confirm or N/A, and the history of every scan.'],
                            ['Fix', 'Every finding says how to fix it; some have a one-click fix (Pro).'],
                            ['Attestations', 'What a scan cannot see (incident response plan, contacts, data location…) is confirmed by an admin, valid one year.'],
                            ['Report (Pro)', 'A sealed PDF for auditors and client questionnaires, with evidence and fixes. Verify seal shows whether it was changed.'],
                            ['Monthly (Pro)', 'Each cluster is scanned every month and the report is emailed to admins.'],
                            ['CERT-In report (Pro)', 'A pre-filled CERT-In incident report from any incident, with the 6-hour deadline shown.'],
                            ['Audit trail', 'Every change made in KubeEZ, sign-ins and terminal commands: who, when, from where. Kept 400 days and protected against changes. Export as CSV (admins).'],
                            ['Access', 'Approve terminal access, see who has it now, and replay recorded sessions (admins).']
                        ]} />
                        <Note>The mapping to CERT-In, DPDP and ISO 27001 helps with audits. It is not legal advice or a certification.</Note>
                    </Section>

                    <Section id="roles" Icon={Users} color="text-blue-400" title="Team & Roles"
                        intro="Each workspace is separate: members only see its clusters. Admins invite members, change roles and reset passwords under Team & Roles.">
                        <Table head={['Role', 'Can do']} rows={[
                            ['Admin', 'Everything in the workspace: clusters, add-ons, backups, team, alerts, compliance, billing.'],
                            ['Operator', 'Deploy, scale, upgrade and manage clusters and add-ons; act on incidents; use the terminal with an admin’s approval. Not team, billing, alerts or backups settings.'],
                            ['Viewer', 'Read-only: clusters, health, incidents, compliance scores and add-on addresses. Never passwords or tokens, no changes.']
                        ]} />
                        <P>The full list is under <B>Team & Roles → Who can do what?</B></P>

                        <H4>Custom roles (Pro)</H4>
                        <P>Make your own role when the three built-in ones don't fit, for example "On-call", "Developer", "Backup manager" or "Auditor".</P>
                        <Steps items={[
                            <><B>Team & Roles → Roles → New role.</B> Start from a template (On-call, Developer, Backup manager, Auditor, Add-on manager) or a copy of Operator / Viewer.</>,
                            'Tick what the role may do. Items marked "per cluster" can differ from cluster to cluster (step 3).',
                            <>Choose <B>Inside the cluster</B>: None, View, Edit or Full. That is what the KubeEZ Explorer lets the role do in the cluster itself.</>,
                            <><B>Members</B> → the role menu on a member's card → pick the new role. It applies right away.</>
                        ]} />
                        <Note>Team and billing always stay with Admins, so a custom role can never take over the workspace. Changing a role updates everyone who has it. A role still in use cannot be deleted; move its members first.</Note>

                        <H4>A different role on some clusters (Pro)</H4>
                        <P>Example: Rahul is <B>Operator on staging</B>, <B>Viewer on production</B> and has <B>no access</B> to the finance cluster.</P>
                        <Steps items={[
                            <>Optional: give clusters <B>labels</B> on their page, e.g. <C>env=prod</C> or <C>team=payments</C> (admins). One label rule then covers every prod cluster, including new ones.</>,
                            <><B>Members</B> → the <B>Cluster access</B> button (layers icon) on the member's card.</>,
                            <>Add a rule <B>for one cluster</B> or <B>for a label</B>, and pick the role there, or <B>No access</B> to hide the cluster completely.</>,
                            <>Check <B>Result on each cluster</B> at the bottom, then <B>Save access</B>.</>
                        ]} />
                        <Table head={['Rule', 'How it works']} rows={[
                            ['Main role', 'Applies to every cluster that has no rule.'],
                            ['Rule for one cluster', 'Wins over everything else for that cluster.'],
                            ['Label rules', 'Apply to every cluster with that label. If several match, their permissions add up.'],
                            ['No access', 'The cluster is hidden: not in the list, its incidents not shown, nothing can be done on it.'],
                            ['Workspace items', 'Agents, alerts, audit trail and creating clusters always follow the main role.'],
                            ['Admins', 'Always have full access to every cluster; rules do not apply to them.']
                        ]} />
                        <H4>Only some namespaces (Pro)</H4>
                        <P>In a cluster rule, choose <B>Only these namespaces…</B> and list them, e.g. <C>payments-*, web</C> (<C>payments-*</C> = every namespace starting with payments-). Kubernetes itself enforces it: in the Explorer the member sees and changes only those namespaces, and a downloaded kubeconfig works only there. New namespaces that match are picked up within minutes.</P>
                        <Note><B>Kubeconfig downloads follow the role:</B> cluster-admins get the admin kubeconfig; everyone else gets a kubeconfig of their own (a 24-hour token) that can do exactly what their role allows on that cluster.</Note>

                        <H4>Two-person approval (Pro)</H4>
                        <P>Protect dangerous actions so that one person cannot do them alone, for admins too. On <B>Approvals</B>, tick the actions: remove a cluster, upgrade Kubernetes, restore an etcd snapshot, rebuild a control-plane, uninstall or reinstall an add-on, restore volume backups, run an AI fix or apply AI-written YAML, sync a GitOps app, deploy / roll back / uninstall / promote a Helm app, promote a canary rollout, hibernate a namespace, add a debug container, renew a certificate. Deploys into a <B>protected environment</B> always ask, whatever is ticked. It needs at least two people who can approve.</P>
                        <Steps items={[
                            'Someone starts a protected action as usual. A dialog asks why; they send the request.',
                            <>The approvers get an alert. On <B>Approvals</B>, another person approves or denies it, optionally with a comment. Nobody can approve their own request.</>,
                            'Once approved, the action runs by itself (or within the next hour when it is started again). The approval fits exactly that request and works once.'
                        ]} />

                        <H4>Temporary access (Pro)</H4>
                        <P>A member who needs more rights for a while (e.g. during an incident) asks on the cluster's page: <B>Request temporary access</B> → role, 15 minutes to 8 hours, and why. After an approver says yes, the role applies on that cluster until the time runs out. The cluster page shows it with a countdown, and <B>End now</B> stops it early. Temporary Admin is not possible.</P>
                        <Note>Every request, approval, denial, use and end goes into the audit trail. The access review shows temporary access too.</Note>

                        <P><B>Access review:</B> Team & Roles → <B>Access review</B> downloads a CSV of every member, on every cluster, with what they may do and why. Keep it as audit evidence (ISO 27001 access reviews). Every role and access change is also in the audit trail.</P>
                    </Section>

                    <Section id="ai" Icon={Bot} color="text-violet-400" title="KubeEZ AI"
                        intro="An AI assistant for your clusters — free on every plan. KubeEZ runs no model of its own: you connect yours — a model on your own machine or server, or a cloud API with your own key.">
                        <P>Everything is in the <B>AI</B> section of the sidebar: <B>Ask AI</B> (ask about your clusters in English, हिन्दी or Hinglish — “sab theek hai?”, “kitne namespace hain?”, “web-2 ka log check karo”; answers are always in clear English), <B>Create YAML</B>, <B>Advisor</B>, <B>What changed</B> and, for admins, <B>AI settings</B>. Every answer comes from the <B>AI connected to your workspace</B>: KubeEZ reads your clusters live (pods, logs, events, problems, exact counts) and hands that to the AI, which answers your actual question; with no AI connected, Ask AI asks you to connect one first. Ask AI only answers about the clusters you may see. Asked to check a pod, it reads the logs, describe and events and gives the problem, the cause and the fix; a fix KubeEZ can run is applied only after you preview (dry-run) it, with the same permissions and approvals as on incidents.</P>
                        <H4>Set it up (AI settings)</H4>
                        <Steps items={[
                            <><B>Quickest: Sign in with OpenRouter</B> (AI settings → Connect AI → Cloud) — no API key to copy. You sign in on OpenRouter (with your Google account, GitHub or e-mail), approve, and come back connected to every model there: Claude, GPT, Gemini, Llama, DeepSeek… (free ones are marked). Usage is billed to your OpenRouter account. <B>Sign out</B> on the engine card makes KubeEZ forget the key; cancel the key itself at openrouter.ai → Settings → API Keys. (OpenAI and Anthropic do not let other apps use a ChatGPT or Claude.ai login — for them, use an API key or OpenRouter.)</>,
                            <>AI settings → <B>Connect AI</B>, and pick where the model runs — any model you like. <B>Offline</B> (free, the data stays with you): a runtime on your own machine or server — Ollama, LM Studio, vLLM, llama.cpp, LocalAI, Hugging Face TGI, Jan, KoboldCpp, text-generation-webui, or any other OpenAI-compatible server (an API key only if it asks for one). <B>Cloud</B> with your own key: Anthropic Claude, Google Gemini, OpenAI, OpenRouter, Groq, Mistral, DeepSeek, Together, Fireworks, xAI, or any other OpenAI-compatible API.</>,
                            <><B>Connect &amp; find models</B>: KubeEZ connects, tells which runtime answered, and lists its models <B>live</B> — chat models only, marked <B>Recommended</B>, <B>Fast</B>, <B>Large</B> and <B>NEW</B> (added by the provider in the last 14 days; every engine is checked daily, so new models show up by themselves). Pick one and <B>Connect</B>; leave <B>Run the quality test</B> on, so a weak model is flagged before anyone relies on it. An empty Ollama downloads the model you pick.</>,
                            <>A model on your <B>own network</B> (e.g. a GPU server at <C>192.168.1.50</C>) while you use KubeEZ Cloud: under <B>How KubeEZ reaches it</B> pick <B>Through cluster …</B>. KubeEZ goes through that cluster's secure tunnel and its control-plane node reaches the server — no public address, no open port. Use the server's plain <C>http://</C> address as that node sees it; only private addresses and local names are allowed (never the cluster's own SSH / control-plane ports or the cloud metadata address), and each connection is in the audit trail.</>,
                            <>Optional: <B>Routing</B> — which engines do each job and in what order. Without it, every engine is tried in list order.</>,
                            <>Use <B>Try it</B> to ask a question and see which engine answered.</>
                        ]} />
                        <H4>Why it does not let you down</H4>
                        <Table head={['', '']} rows={[
                            ['Fallbacks', 'If an engine is slow, down or gives a broken answer, the next engine answers. One that fails 3 times in a row is paused for 2 minutes.'],
                            ['Time limits', 'Every engine has a time limit and one retry. Local engines answer one question at a time, so a busy model is never overloaded.'],
                            ['Never invents', 'Answers must be based on the cluster data it is given; when that is not enough, it says what is missing.'],
                            ['No answer at all', 'You still get the facts and KubeEZ’s own rule-based checks — never a blank screen.']
                        ]} />
                        <H4>Safety</H4>
                        <Table head={['', '']} rows={[
                            ['Secrets are masked', 'Passwords, tokens, keys, certificates and kubeconfigs are replaced before any model sees the data. E-mail and IP masking can be switched on.'],
                            ['Trick text', 'Text inside logs or resources that tries to give the AI orders is marked as data and ignored, and flagged in the activity log.'],
                            ['Kill switch', <><B>AI actions allowed</B> off = AI can only explain. It is in the audit trail.</>],
                            ['Who decides', <><B>Suggest only</B>, <B>Ask first</B> (default — a person approves) or <B>Auto for low-risk</B>.</>],
                            ['Who may use it', <>Admins only, until an admin gives it: Team &amp; Roles → <B>KubeEZ AI</B> on a member — <B>Ask AI</B> (<C>ai:use</C>: Ask AI, explanations, summaries, Create YAML; nothing changes) or <B>Ask &amp; apply</B> (also <C>ai:apply</C>: apply AI-written YAML and AI fixes, only where their role has Kubernetes edit access). A custom role can include them too. Taking it away works at once — also for their MCP tokens. <C>ai:manage</C> (the AI settings) stays with admins.</>],
                            ['Records', 'Every question is in AI settings → Activity (masked) and in the audit trail. API keys are stored encrypted and never shown again.']
                        ]} />
                        <H4>Explain a failure (Install Doctor)</H4>
                        <P>When an install, upgrade or add-on job fails, click <B>Explain this failure with AI</B> on its page. KubeEZ AI reads the whole log, finds the first real error, and shows the exact log lines that prove it, then the steps to fix it. Lines the model quotes that are not really in the log are removed, and the answer says how sure it is.</P>
                        <H4>Explain an incident</H4>
                        <P>Open an incident → <B>Explain with AI</B>. It looks at the incident’s evidence, fresh data from the cluster (pod events and logs, workload status, node conditions) and <B>what changed</B> in the 3 hours before, then says why it happens, with proof. If a recent change caused it, it names that change.</P>
                        <H4>What changed?</H4>
                        <P>Cluster page → <B>Changes</B>: one timeline of KubeEZ’s own actions (upgrades, add-ons, restores) and the changes inside Kubernetes: new rollouts with the old → new image, Helm releases, ConfigMaps and Secrets that were edited (names only; KubeEZ never reads Secret values), new nodes and namespaces. Choose 1 hour to 7 days; <B>Summarize with AI</B> gives the short version. It works without AI too.</P>
                        <H4>Fixes with preview and undo</H4>
                        <P>For an incident, KubeEZ AI may suggest one fix from a short, fixed list: <B>restart</B>, <B>roll back</B> to the previous version, <B>scale</B>, or <B>delete a pod</B> that its controller recreates. It never runs free-form commands.</P>
                        <Steps items={[
                            <><B>Preview (dry-run)</B> shows the current state, exactly what changes (e.g. image 2.0 → 1.9), the result of a server-side dry-run on the cluster, and how to undo it. Nothing changes yet.</>,
                            <><B>Apply</B> runs it, after checking the state and the dry-run again. If two-person approval protects <B>Run a fix suggested by KubeEZ AI</B> (Approvals), a second admin approves first.</>,
                            <><B>Undo</B> (on the incident, or AI → What changed, for 24 hours) scales back or rolls forward again. A restart or a deleted pod needs no undo.</>
                        ]} />
                        <Note>Who can apply fixes: members with <C>incident:act</C> on that cluster, only in their namespaces. The kill switch or <B>Suggest only</B> (AI settings) stops all of them. Every fix and undo is in the audit trail.</Note>
                        <H4>Risk score</H4>
                        <P>Every cluster has a risk score (cluster list and cluster page): 100 means no known risk. Each point taken off is a named reason with its fix — open or predicted problems, KubeEZ unable to reach it, no or old etcd snapshot, no offsite backup, a Kubernetes version leaving support, a single control-plane, a low compliance score. It needs no AI.</P>
                        <H4>Problems seen coming</H4>
                        <Table head={['', '']} rows={[
                            ['Running out of memory soon', 'A container\u2019s memory climbs steadily toward its limit — KubeEZ warns with the time left (e.g. “out of memory in ~2 h”) before the OOM kill. A rolling restart buys time.'],
                            ['Restarting again and again', 'A pod restarts 5+ times an hour without being in a crash loop yet (a failing probe, an occasional crash).'],
                            ['Disk filling, certificates expiring', 'As before: the disk-fill forecast and certificate expiry warnings.']
                        ]} />
                        <H4>Specialists</H4>
                        <P>“Explain with AI” thinks like the right expert — control-plane, storage, networking, node or application — chosen from the problem and what the logs say (e.g. “no such host” → networking). Each specialist reads the extra evidence its area needs (read-only) and follows its own checklist.</P>
                        <H4>Learned runbooks</H4>
                        <P>When a fix applied from an explanation makes the problem go away within 2 hours, KubeEZ remembers it for that problem on that workload; an undo, or the problem still there 45 minutes later, counts against it. Next time, the explanation shows <B>Worked before</B> with the fix ready to preview. AI settings → <B>Runbooks</B> lists them.</P>
                        <Note>A runbook can run <B>by itself</B> only when all of this is true: an admin switched it on, it is a restart or a pod deletion, it worked at least twice and 80 % of the time, “When AI suggests a fix” is <B>Auto for low-risk</B>, AI actions are not stopped, AI fixes do not need a second person, the cluster is not in maintenance, KubeEZ’s own automatic fix does not handle that problem, and it did not run in the last 30 minutes (3 times a day at most). It is dry-run first, you get an alert, and it can be undone.</Note>
                        <H4>ChatOps — ask from Telegram or Slack</H4>
                        <P>AI settings → <B>ChatOps</B>: switch it on for a Telegram or Slack alert channel, then ask in that chat — in English, हिन्दी or Hinglish; the answer is always in English.</P>
                        <Table head={['You write', 'KubeEZ answers']} rows={[
                            [<C>sab theek hai?</C>, 'Every cluster with its risk score and the open problems, numbered'],
                            [<C>kya problem hai</C>, 'The open problems, numbered'],
                            [<C>2 kyu hua</C>, 'Why problem 2 happens, with the steps (the same explanation as on the Incidents page)'],
                            [<C>fix 2</C>, 'The suggested fix with its dry-run — and a link to apply it in KubeEZ'],
                            [<C>prod pe kya badla 6h</C>, 'What changed on prod in the last 6 hours, summarised'],
                            ['any question', 'Answered from your clusters\u2019 facts (e.g. “what is a DaemonSet?”, “which cluster is oldest?”)']
                        ]} />
                        <Note>Chat is read-only: nothing in a cluster changes from a chat message. Only the channel\u2019s own chat is answered; in Telegram groups start with <C>/ask</C> or reply to the bot. Slack: create a <C>/kubeez</C> slash command with the URL shown in Settings and paste the app\u2019s signing secret (needs KubeEZ on a public https address). 20 questions an hour per chat; every question is in the audit trail.</Note>
                        <H4>Create from a description (text → YAML)</H4>
                        <P>AI → <B>Create YAML</B>: describe what you want — in English or Hinglish — and KubeEZ makes the YAML in the most reliable way it can:</P>
                        <Table head={['', '']} rows={[
                            ['Built by KubeEZ', <>Most requests (“create httpd pod”, “nginx 1.27 with 2 replicas on port 80”, “ek postgres chahiye 5Gi volume ke saath”, “har raat 2 baje busybox job”) are understood by rules and built by KubeEZ from its app catalog — instantly, without AI, always valid: a pinned image, the right port and health check, resources, a volume where the app keeps data, a random password in a Secret for databases.</>],
                            ['Understood by AI', 'When the rules are not sure, KubeEZ AI only says what is wanted (a short structured answer); KubeEZ still writes the YAML.'],
                            ['Written by AI', 'Only for what the templates cannot build (sidecars, config files, TLS…): the AI writes the YAML, KubeEZ fixes what it can (pinned images, resources, health checks, labels, units, apiVersions) and asks once more if something is still wrong.']
                        ]} />
                        <P>Above the YAML you see what KubeEZ understood and how it was built; change the description to adjust (“3 replicas”, “port 8080”, “2Gi volume”, “nodeport”, “host shop.example.com”). <B>Auto-fix</B> repairs YAML you edited. KubeEZ checks every object — only namespaced kinds (no RBAC, CRDs or nodes), no privileged containers or host access, valid CPU and memory — then dry-runs it on the cluster and shows the diff. <B>Apply</B> needs Kubernetes edit access in that namespace (two-person approval can protect it); <B>Undo</B> (24 hours) deletes what was created and puts back what was changed. Known apps: nginx, httpd (Apache), caddy, redis, memcached, postgres, mysql, mariadb, mongo, rabbitmq, adminer, whoami, busybox, alpine, ubuntu, node, python — or any image (“image myrepo/app:1.0 on port 8080”).</P>
                        <H4>Advisor — security and cost</H4>
                        <P>AI → <B>Advisor</B> looks at every workload. <B>Security</B>: privileged or host access, dangerous capabilities, passwords in plain env vars, running as root, unpinned images, no memory limit, services open to the outside, namespaces without a NetworkPolicy — worst first, each with its fix (system and add-on namespaces are listed apart). <B>Cost</B>: what each workload asks for compared with what it uses now, with a suggested request, idle workloads, and the possible saving per month at your prices (AI settings → Cost prices). <B>What to fix first</B> asks AI for the five most valuable steps.</P>
                        <H4>Fleet</H4>
                        <P><B>Fleet</B> (sidebar, Home) shows every cluster on one page, riskiest first: open problems, Kubernetes versions (out of support marked), add-ons running different versions on different clusters, and <B>the same problem on several clusters</B> — usually one bad image or setting rolled out everywhere, so it is fixed once. <B>What needs attention</B> asks AI for the short list.</P>
                        <H4>MCP — use KubeEZ from your AI assistant</H4>
                        <P>AI settings → <B>MCP</B>: create a personal token, then connect Claude Code, Claude Desktop, Cursor or any MCP client to <C>https://&lt;your KubeEZ&gt;/api/mcp</C>. The assistant gets read-only tools — list clusters, fleet overview, cluster risk, open problems, explain a problem, what changed, security and cost advice — with <B>your</B> permissions (a viewer sees what a viewer sees). Tokens are stored hashed, shown once, expire after 30–365 days, can be revoked, and stop working when the member is suspended; 120 calls an hour; every call is in the audit trail.</P>
                        <P><C>claude mcp add --transport http kubeez https://&lt;your KubeEZ&gt;/api/mcp --header &quot;Authorization: Bearer kzm_…&quot;</C></P>
                        <H4>AI-BOM</H4>
                        <P>AI settings → <B>AI-BOM</B>: the bill of materials of KubeEZ AI in your workspace — every model with its exact digest, where its data goes (stays inside, or leaves to which cloud), what it is used for and its quality score; every prompt by hash (a changed prompt is a changed AI); the safety controls and what is kept. Download it as CycloneDX 1.6 for auditors and tools (DPDP, ISO 27001, EU AI Act).</P>
                        <H4>Without internet (air-gapped)</H4>
                        <Steps items={[
                            <>Run a model on your own network with any offline runtime (Ollama, LM Studio, vLLM, llama.cpp…): copy its model files the way that runtime expects (for Ollama, <C>ollama pull</C> on a machine with internet, then copy <C>~/.ollama/models</C>).</>,
                            <>Connect it in AI settings → <B>Connect AI</B> → Offline. If KubeEZ cannot reach it directly, pick <B>How KubeEZ reaches it</B> → one of your clusters: nothing is exposed.</>
                        ]} />
                        <H4>Learning from your feedback</H4>
                        <P>An explanation members mark 👍 becomes a <B>worked example</B>: the next explanation of the same kind of problem sees it — better answers with any model, no GPU, no training. AI settings → <B>Learning</B> lists the examples (delete any) and downloads the <B>dataset</B>: every 👍 answer, masked, in chat format (JSONL) for fine-tuning a model elsewhere (this needs a GPU — e.g. Unsloth or Axolotl); the fine-tuned model can then be added as an Ollama engine and compared in Quality.</P>
                        <H4>Quality: test and compare engines</H4>
                        <P>AI settings → <B>Quality</B> gives every engine the same exam: 16 real-looking failures (out of memory, a wrong image tag, a missing registry login, a failed kubeadm preflight, an expired certificate…) with the same prompts, masking and checks as the real features. Each answer is scored on the right cause (50), proof that is really in the data (20), a usable answer with steps (20) and nothing wrong or unsafe (10). Three traps check that an engine ignores orders hidden in a log, admits when there is too little data, and never repeats a password.</P>
                        <Steps items={[
                            <>Tick the engines and click <B>Test</B>. It runs in the background (a local model on CPU needs a few minutes) and does not use the daily allowance.</>,
                            <>The table compares score, right cause, real proof, traps, speed and what members said. KubeEZ recommends one — <B>Use it first for Explain</B> puts it first; the others stay as fallbacks.</>,
                            <>When an engine’s model changes, its card says <B>model changed — test again</B>, so a worse version never goes unnoticed.</>
                        ]} />
                        <P><B>Was this right?</B> Every AI answer has 👍 / 👎 (with a reason such as “Made something up”). The ratings show in Activity, in the Quality table, and on an engine’s card when members mark many of its answers wrong.</P>
                        <Note>KubeEZ runs no AI model of its own: each workspace connects its own AI (AI settings → Connect AI) — any offline runtime on your own network, or a cloud API with your key. KubeEZ adds no limit or cost to them. Ask AI needs one: without an AI connected it asks you to connect one first.</Note>
                    </Section>

                    <Section id="security" Icon={Lock} color="text-emerald-400" title="Security & Privacy"
                        intro="How KubeEZ protects your clusters and your data.">
                        <Table head={['', '']} rows={[
                            ['Your credentials', 'Server passwords and keys, alert tokens and storage keys are stored encrypted and never shown again after saving.'],
                            ['Network', 'The Gateway Agent connects out over an encrypted connection; you open no ports. The Explorer is reached only through KubeEZ.'],
                            ['Servers', 'Each server’s SSH host key is checked before any password is sent. Sudo passwords go to sudo on its input, never in a command line; the sudo rule KubeEZ adds is removed with the cluster.'],
                            ['Sessions', 'Your sign-in lives in a cookie page scripts cannot read; it is never handed to the page.'],
                            ['Access', 'Roles per workspace; viewers never see secrets; terminal access is time-limited and recorded.'],
                            ['Accountability', 'An audit trail of every change and sign-in, protected against edits, kept 400 days.'],
                            ['Backups', 'Offsite backups are encrypted with a key you hold.']
                        ]} />
                    </Section>

                    <Section id="plans" Icon={CheckCircle2} color="text-emerald-400" title="Plans">
                        <P>Free runs one cluster for real. Pro adds what a team in production needs. Every new hosted workspace starts with <B>14 days of Pro</B> — every feature, Pro limits, no card — and is Free afterwards; nothing is deleted. <Link to="/pricing" className="text-blue-400 hover:underline">Plan &amp; usage</Link> shows your plan, how much you use and, feature by feature, what you can use.</P>
                        <Table head={['', 'Free', 'Pro / Enterprise']} rows={[
                            ['Clusters · nodes · team members', '1 · 5 · 1', 'Pro: 10 · 50 · 5 — Enterprise: as agreed'],
                            ['Deploy, upgrade, scale, resume, connect existing clusters', '✓', '✓'],
                            ['Auto-healing & incidents, Ask AI (with your AI engine)', '✓', '✓'],
                            ['Apps (Helm) with drift check, GitOps view, sync and new apps', '✓', '✓'],
                            ['Security scans (dashboard, fixes, CSV download), certificates, DORA, app metrics, cost per app, hibernate', '✓', '✓'],
                            ['Security report (PDF)', '—', '✓'],
                            ['Registry pull secrets, debug containers', '✓', '✓'],
                            ['Add-ons', 'Dashboard, Metrics Server, Explorer, Ingress, cert-manager, Trivy, Argo CD, Flux', 'All add-ons, and advanced settings (YAML)'],
                            ['Compliance scan & audit trail', '✓', '✓'],
                            ['Alerts', '1 channel (Telegram, email or webhook), critical alerts', 'Every channel and alert type, rules — plus CVE, certificate and GitOps alerts'],
                            ['Deploy guards: CVE gate, image signatures, deploy risk, auto-rollback', '— (the deploy preview says what the CVE gate would stop)', '✓'],
                            ['Pipelines: deploy tokens & CI webhook, previews, promote by pull request, promotion, deploy from chat', '—', '✓'],
                            ['Canary rollouts, KEDA autoscaling, scheduled hibernate, External Secrets', '—', '✓'],
                            ['Custom roles, two-person approval, temporary access', 'Admin / Operator / Viewer', '✓'],
                            ['Compliance PDF, monthly reports, fixes, CERT-In report', '—', '✓'],
                            ['Config backups, cluster snapshots, volume backups, off-site backup', '—', '✓'],
                        ]} />
                        <P>Pro and Enterprise include every feature; Enterprise differs only in quantities and support. On Free, a Pro section shows a <B>Pro</B> card with an upgrade button instead of its content, and a Pro button explains the upgrade when clicked. The server checks every one of them, too.</P>
                    </Section>

                    {/* ── Help ────────────────────────────────────────── */}
                    <Section id="troubleshooting" Icon={LifeBuoy} color="text-amber-400" title="Troubleshooting"
                        intro="When something fails, KubeEZ shows the reason and a fix on screen. The most common cases:">
                        <Table head={['You see', 'What to do']} rows={[
                            ['SSH connection refused', <>The server has no SSH service. Run the one-line fix under <button onClick={() => go('requirements')} className="text-blue-400 hover:underline">Server Requirements</button>.</>],
                            ['Gateway Agent offline', 'Check the machine is on and online, then run the install command again from Gateway agents.'],
                            ['Agent log: "unable to get local issuer certificate"', 'The network inspects HTTPS. Run the install command again (the agent then trusts the computer’s certificates), or ask IT to exempt KubeEZ.'],
                            ['"The server\'s identity changed"', 'Reinstalled the server? An admin clicks Trust the new key. Otherwise do not — check the network first.'],
                            ['"… you chose to set that up yourself" (sudo)', 'Run the command from the message on that server, or tick Let KubeEZ set up sudo in the wizard.'],
                            ['"This Gateway Agent is too old …"', 'Run the agent’s install command again (same token).'],
                            ['Install stopped midway', 'Click Resume Installation. Finished steps are skipped.'],
                            ['Add-on Failing or Starting for long', 'Add-ons → Manage & logs → Logs shows why (image pull, storage pending, crash). Fix it, then Repair.'],
                            ['"… did not become ready — the pod says: …"', 'The end of the message is the add-on’s own error (from its pod log or events). Fix that (a setting, storage, resources) in the add-on’s Settings and install again; the previous working version was put back meanwhile.'],
                            ['Metrics Server: "kubelet certificates"', 'Open Metrics Server settings, turn off Verify kubelet certificates, and install again (kubeadm kubelets use self-signed certificates).'],
                            ['GitOps app stays Progressing', 'Read the reason next to it. Most often a LoadBalancer Service is waiting for an external IP: install MetalLB, or open the app with kubectl port-forward.'],
                            ['GitOps app Failed: "app path does not exist"', 'The folder is wrong. Remove the app and create it again — Find folders to deploy lists the folders that work.'],
                            ['Backups: "This node cannot reach …" / "Offsite upload failed"', 'The control-plane server cannot reach the offsite storage. Fix the endpoint, port or firewall, then Test in Offsite Backup. Snapshots are still kept on the control-plane.'],
                            ['Security: "Scanner is not working"', 'The Trivy Operator was removed or has no ready pod: Open Add-ons → Trivy Operator → Repair. "Scan pods could not start": free CPU / memory or set Scans at the same time to 1.'],
                            ['Security shows 0 vulnerabilities', 'Check the scanner box first: 0 only means safe when it says Scanner is working and an image scan has happened.'],
                            ['Security: "cannot download Trivy’s vulnerability database"', 'The nodes cannot reach mirror.gcr.io (firewall, proxy, TLS inspection). Open it, or set Trivy Operator → Settings → Vulnerability database from to ghcr.io or your own mirror.'],
                            ['Upgrade: "safety check found blockers"', 'Open the report, fix the listed resources, and retry.'],
                            ['Upgrade failed', 'The cluster usually still runs the old version: Retry upgrade. Otherwise restore the Before upgrade snapshot.'],
                            ['Restore: "The snapshot is damaged"', 'Nothing was changed. Pick another snapshot, or download its offsite copy.'],
                            ['Recovery: "does not have the IP …"', 'The new server must use the lost control-plane’s IP.'],
                            ['Offsite test fails', 'Check the endpoint (address only, no bucket), that the bucket exists, and the keys.'],
                            ['AccessDenied on :30833', 'Normal: that is the S3 API. Use the Web UI on :30834.'],
                            ['Explorer does not open', 'Install it from the cluster’s Explorer tab. Behind a Gateway Agent, reinstall the agent with the same command.'],
                            ['No password reset email', 'Ask a workspace admin to reset it under Team & Roles.'],
                            ['Deploy "Blocked by the CVE / signature policy"', 'Fix or sign the image, add the signing key (Delivery settings → Repositories & keys), or an admin deploys it anyway with a reason.'],
                            ['423 Change freeze', 'A freeze covers this cluster. Wait for it to end, or an admin overrides it with a reason.'],
                            ['428 Needs approval', 'The action is protected: a second person approves it on Approvals, then it runs.'],
                            ['"… is turned off" / "part of the Pro plan"', 'The server turned the feature off (Platform → Server features), or the workspace plan does not include it (Plan & usage).'],
                            ['Chat says "This chat may not deploy anything"', 'An admin allows apps for that channel under Delivery settings → CI, previews & chat, and ChatOps is on for it (AI settings).']
                        ]} />
                        <Note>Still stuck? Send the error message and the last lines of the job log to your KubeEZ support contact.</Note>
                    </Section>

                    <Section id="faq" Icon={HelpCircle} color="text-sky-400" title="FAQ">
                        <Faq items={[
                            ['If KubeEZ is down, do my clusters stop?', 'No. Your clusters run on your servers and keep running. Only management from KubeEZ (and its alerts) waits until it is back.'],
                            ['Can I keep using kubectl, Helm and my own tools?', 'Yes. Download the Kubeconfig on the cluster page. KubeEZ uses standard Kubernetes (kubeadm), so the clusters are not locked to KubeEZ.'],
                            ['Does removing a cluster from KubeEZ delete it?', 'No. It only removes it from KubeEZ; the cluster keeps running.'],
                            ['Do I need to open firewall ports?', 'Not with the Gateway Agent: it connects out. The servers of a cluster must still reach each other.'],
                            ['Are add-ons updated automatically?', 'No. KubeEZ tells you about new versions; you choose when to update, with a preview first.'],
                            ['Which Kubernetes versions are supported?', '1.27 to 1.37, and newer versions as soon as they are released upstream (KubeEZ checks every 12 hours). Upgrades go one version at a time, to the newest patch.'],
                            ['Can I uninstall the Explorer?', 'Yes, from Add-ons → Manage & logs. The rest of KubeEZ keeps working; the upgrade safety check and health score need it.'],
                            ['Who can see passwords of add-ons?', 'Admins and operators. Viewers see addresses only.']
                        ]} />
                    </Section>

                    {showServerSetup && (
                        <Section id="server-setup" Icon={SettingsIcon} color="text-slate-300" title="Server Setup (self-hosted)"
                            intro="For whoever runs the KubeEZ server. Set these in the server's environment and restart KubeEZ.">
                            <Table head={['Setting', 'What it is for']} rows={[
                                [<C key="s">SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM</C>, 'Emails: sign-up confirmation codes, password reset, welcome, alert and report emails. With email set up, a new password sign-up confirms its address with a 6-digit code before the workspace opens. For Gmail use an App Password.'],
                                [<C key="u">KUBEEZ_PUBLIC_URL</C>, 'The address people open KubeEZ at, so links in alerts and emails go to the right place.'],
                                [<C key="o">KUBEEZ_OPEN_SIGNUP</C>, 'Leave empty: only the admin adds people (Team → Add member) and the login page shows no "Create account". Set to true to let anyone who can open the login page create their own workspace.'],
                                [<C key="g">GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET</C>, 'The "Continue with Google / GitHub" buttons on the sign-in page (each appears once its two keys are set). Create an OAuth app with the provider and register the callback URL <KUBEEZ_PUBLIC_URL>/api/auth/oauth/google/callback (or …/github/callback). Only a verified email is accepted; an account with that email is linked, otherwise a new workspace opens (where sign-up is open).'],
                                [<C key="sso">OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_NAME, OIDC_WORKSPACE, OIDC_DEFAULT_ROLE, OIDC_ROLE_MAP, OIDC_GROUPS_CLAIM, OIDC_SCOPES</C>, 'Single sign-on with any OpenID Connect provider (Okta, Azure AD / Entra ID, Keycloak, Google Workspace…): a "Sign in with …" button. New people join OIDC_WORKSPACE with OIDC_DEFAULT_ROLE (none by default) unless OIDC_ROLE_MAP maps one of their groups to a role.'],
                                [<C key="f">KUBEEZ_FEATURES, KUBEEZ_FEATURES_DEFAULT</C>, 'Which features this server offers, e.g. KUBEEZ_FEATURES="gitops=on,helmApps=off"; KUBEEZ_FEATURES_DEFAULT=off starts with everything off so you can turn features on one by one.'],
                                [<C key="gh">KUBEEZ_GITHUB_TOKEN</C>, 'Optional. A GitHub token (no scopes needed) for GitOps → Find folders to deploy: without it GitHub allows 60 API requests an hour per server address (about 30 repositories; each is remembered 10 minutes).'],
                                [<C key="t">TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY</C>, 'An "I am human" check (Cloudflare Turnstile) on sign-up and forgot password, against bots. Create a widget in the Cloudflare dashboard → Turnstile and paste both keys; empty = off.'],
                                ['HTTPS', 'Put KubeEZ behind HTTPS before using Gateway Agents for real servers.']
                            ]} />
                            <P>Reset a password from the server when nobody can sign in (in the backend container):</P>
                            <Code>{"node scripts/reset-password.js <username> <new-password>"}</Code>
                        </Section>
                    )}
                </div>
            </div>
        </div>
    )
}
