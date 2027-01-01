import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch } from '../context/AuthContext'
import {
    Bell, Send, MessageCircle, Mail, Webhook, Hash, Users, Plus, Trash2, Loader2, CheckCircle2,
    X, Moon, RefreshCw, Clock, History, Pencil, AlertTriangle, Power, Lock, Sparkles, Siren
} from 'lucide-react'
import LoadError from './ui/LoadError'
import Dialog, { useAsk } from './ui/Dialog'

// Alert channels + rules for the workspace (the Alerts page)

const TYPE_META = {
    telegram: { Icon: Send, color: 'text-sky-300', help: '1) Create a bot with @BotFather and paste its token. 2) Send /start to the bot from your Telegram — or add it to your group/channel and post a message there. 3) Click "Find my chat ID" and pick the chat. The chat ID is you or your group, never the bot.' },
    slack: { Icon: Hash, color: 'text-fuchsia-300', help: 'Slack → Apps → Incoming Webhooks → Add to a channel → copy the webhook URL.' },
    teams: { Icon: Users, color: 'text-indigo-300', help: 'Teams channel → Workflows → "Post to a channel when a webhook request is received" → copy the URL.' },
    whatsapp: { Icon: MessageCircle, color: 'text-emerald-300', help: 'Uses Twilio\'s WhatsApp API: Account SID + Auth Token from the Twilio console. Testing: From = the sandbox number +14155238886, and first send "join <your code>" to it from the phone in To. WhatsApp allows free text only within 24 h of that phone\'s last message — for alerts that always arrive, create a Content Template in Twilio (variables {{1}} title, {{2}} details, {{3}} link), get it approved and paste its SID (HX…).' },
    email: { Icon: Mail, color: 'text-amber-300', help: 'Sent through the server\'s SMTP settings. Up to 10 addresses, comma-separated.' },
    webhook: { Icon: Webhook, color: 'text-slate-300', help: 'KubeEZ POSTs a JSON event (type, severity, title, text, cluster, link) to this HTTPS URL — for PagerDuty, Opsgenie, n8n, your own tools.' }
}
const FIELD_LABEL = { botToken: 'Bot token', chatId: 'Chat ID', webhookUrl: 'Webhook URL', accountSid: 'Account SID', authToken: 'Auth token', from: 'From (WhatsApp number)', to: 'To', url: 'URL', contentSid: 'Template SID (optional)' }
const FIELD_HINT = { to: { whatsapp: '+919812345678', email: 'ops@company.com, oncall@company.com' }, from: { whatsapp: '+14155238886' }, chatId: { telegram: '-1001234567890' }, contentSid: { whatsapp: 'HX… — approved template, delivers outside the 24 h window' }, webhookUrl: { slack: 'https://hooks.slack.com/services/…', teams: 'https://…logic.azure.com/… or …powerplatform.com/…' } }
const SEV = { critical: 'text-red-300', warning: 'text-amber-300', success: 'text-emerald-300', info: 'text-sky-300' }
const input = 'w-full bg-black/40 border border-white/10 focus:border-blue-500/50 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-600 outline-none'
const fmt = (iso) => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

// Connect a Telegram chat without knowing its ID: open the bot via a t.me
// link, press Start (or add it to a group) — KubeEZ watches the bot for a few
// minutes and fills in the chat ID itself.
function TelegramChatFinder({ form, setForm }) {
    const [state, setState] = useState(null)   // null | { busy, bot, chats, error, watching }
    const timer = useRef(null)
    const stop = () => { clearTimeout(timer.current); timer.current = null }
    useEffect(() => stop, [])
    const isBotChat = (v) => !v || /bot$/i.test(v)
    const ask = async () => {
        const r = await apiFetch('/api/notifications/telegram/chats', { method: 'POST', body: JSON.stringify({ botToken: form.config.botToken || '', channelId: form.id }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'Could not ask Telegram')
        return j
    }
    const connect = async () => {
        stop()
        setState({ busy: true })
        const started = Date.now()
        const poll = async () => {
            try {
                const j = await ask()
                const chats = j.chats || []
                // exactly one chat and nothing useful typed yet → fill it in
                if (chats.length === 1) setForm(f => isBotChat(f.config.chatId) ? { ...f, config: { ...f.config, chatId: chats[0].id } } : f)
                const watching = !chats.length && Date.now() - started < 180000
                setState({ bot: j.bot, chats, watching })
                if (watching) timer.current = setTimeout(poll, 3000)
            } catch (e) { setState({ error: e.message }) }
        }
        poll()
    }
    const pick = (id) => setForm(f => ({ ...f, config: { ...f.config, chatId: id } }))
    const u = state?.bot?.username
    return (
        <div className="mt-2 space-y-2">
            <button type="button" onClick={connect} disabled={state?.busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-300 text-[11px] font-bold hover:bg-sky-500/20 disabled:opacity-50">
                {state?.busy || state?.watching ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                {state?.chats?.length ? 'Search again' : 'Find my chat ID'}
            </button>
            {state?.error && <p className="text-[11px] text-red-300">{state.error}</p>}
            {state?.watching && (
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 p-3 text-[11px] text-slate-300 space-y-2">
                    <p className="font-bold text-white">Waiting for you in Telegram…</p>
                    {u ? (
                        <div className="flex flex-wrap gap-2">
                            <a href={`https://t.me/${u}?start=kubeez`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-black">Open @{u} → press Start</a>
                            <a href={`https://t.me/${u}?startgroup=kubeez`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-200 font-bold hover:bg-white/5">Add to a group</a>
                        </div>
                    ) : <p>Open your bot in Telegram and send /start (or add it to a group and post a message).</p>}
                    <p className="text-slate-500">The chat ID fills in by itself as soon as the bot hears from you. For a channel: add the bot as an admin and post something in the channel.</p>
                </div>
            )}
            {state?.chats && !state.chats.length && !state.watching && (
                <p className="text-[11px] text-amber-300">Nothing arrived from Telegram yet — open the bot, press Start, then click Find my chat ID again.</p>
            )}
            {state?.chats?.length > 0 && (
                <div className="space-y-1">
                    <p className="text-[11px] text-slate-400">{state.chats.length === 1 ? 'Found — filled in:' : 'Pick the chat for alerts:'}</p>
                    {state.chats.map(c => (
                        <button type="button" key={c.id} onClick={() => pick(c.id)}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left text-xs ${form.config.chatId === c.id ? 'border-sky-500/50 bg-sky-500/10 text-white' : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'}`}>
                            <span className="truncate">{form.config.chatId === c.id && '✓ '}{c.name}{c.username ? ` (@${c.username})` : ''} <span className="text-slate-500">· {c.type === 'private' ? 'you' : c.type}</span></span>
                            <span className="font-mono text-[11px] text-slate-400 shrink-0">{c.id}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}


// Every IANA time zone the browser knows (the saved one always included)
const zones = (current) => {
    let list = []
    try { list = Intl.supportedValuesOf('timeZone') } catch { list = ['UTC', 'Asia/Kolkata', 'Europe/London', 'America/New_York'] }
    return list.includes(current) ? list : [current, ...list]
}
const nowIn = (tz) => { try { return new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date()) } catch { return '—' } }

export default function AlertsPanel() {
    const [ask, question] = useAsk()
    const [loading, setLoading] = useState(false)
    const [data, setData] = useState(null)
    // server-setup tips are for whoever runs the server (self-hosted), not hosted customers
    const [selfHosted, setSelfHosted] = useState(false)
    useEffect(() => { fetch('/api/config').then(r => r.ok ? r.json() : {}).then(c => setSelfHosted(c.mode !== 'saas')).catch(() => { }) }, [])
    const [error, setError] = useState(null)
    const [form, setForm] = useState(null)          // { id?, type, name, config, enabled }
    const [busy, setBusy] = useState(null)
    const [notice, setNotice] = useState(null)
    const [rules, setRules] = useState(null)
    const [rulesMsg, setRulesMsg] = useState(null)   // { ok, msg } next to "Save rules"

    const load = async () => {
        setLoading(true)
        try {
            const r = await apiFetch('/api/notifications')
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || 'Could not load alerts')
            setError(null); setData(j); setRules(r => (r && JSON.stringify(r) !== JSON.stringify(data?.rules)) ? r : j.rules)
        } catch (e) { setError(e.message) } finally { setLoading(false) }
    }
    useEffect(() => { load() }, [])
    // editing again after a save hides the old "Saved" note
    useEffect(() => { if (data && rules && JSON.stringify(rules) !== JSON.stringify(data.rules)) setRulesMsg(m => m?.ok ? null : m) }, [JSON.stringify(rules)])
    // a dialog shows only its own save errors, not an older message
    useEffect(() => { if (form) setNotice(null) }, [form?.id, form?.type])

    const call = async (key, method, path, body, ok) => {
        setBusy(key); setNotice(null)
        try {
            const r = await apiFetch(path, { method, body: body ? JSON.stringify(body) : undefined })
            const j = await r.json().catch(() => ({}))
            if (!r.ok || j.ok === false) throw Object.assign(new Error(j.error || 'Request failed'), { upgrade: !!j.upgrade })
            if (ok) setNotice({ ok: true, msg: ok })
            await load()
            return true
        } catch (e) { setNotice({ ok: false, msg: e.message, upgrade: e.upgrade }); return false } finally { setBusy(null) }
    }

    const saveRules = async () => {
        setBusy('rules'); setRulesMsg(null)
        try {
            const r = await apiFetch('/api/notifications/rules', { method: 'PUT', body: JSON.stringify(rules) })
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || 'Could not save the rules')
            setRules(j.rules); setData(d => ({ ...d, rules: j.rules }))
            setRulesMsg({ ok: true, msg: 'Saved — applies to the next alert.' })
        } catch (e) { setRulesMsg({ ok: false, msg: e.message }) } finally { setBusy(null) }
    }

    const remove = async (c) => {
        const only = data.rules?.escalation?.enabled && data.rules.escalation.channelIds?.length === 1 && data.rules.escalation.channelIds[0] === c.id
        const also = [only && 'It is the only channel for escalated alerts: escalation is switched off.', c.chatDeploys > 0 && 'People can no longer deploy from this chat.'].filter(Boolean)
        if (await ask({ title: `Delete ${c.name}?`, text: ['Alerts no longer go there. To stop them for a while, pause it instead.', ...also].join('\n'), confirm: 'Delete channel', danger: true })) call(`del-${c.id}`, 'DELETE', `/api/notifications/channels/${c.id}`, null, `${c.name} deleted.`)
    }

    const saveForm = async () => {
        const body = { type: form.type, name: form.name, config: form.config, enabled: form.enabled, ...(data.plan?.rules !== false ? { routing: form.routing } : {}) }
        const done = form.id
            ? await call('save', 'PUT', `/api/notifications/channels/${form.id}`, body, 'Channel saved.')
            : await call('save', 'POST', '/api/notifications/channels', body, 'Channel added — send a test to check it.')
        if (done) setForm(null)
    }

    if (error && !data) return <LoadError what="Could not load the alert channels" error={error} onRetry={load} busy={loading} />
    if (!data) return <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /></div>

    const rulesDirty = !!rules && JSON.stringify(rules) !== JSON.stringify(data.rules)
    const plan = data.plan || { paid: true, channelTypes: Object.keys(data.types), maxChannels: null, rules: true }
    const usable = data.channels.filter(c => !c.locked).length
    const full = plan.maxChannels != null && usable >= plan.maxChannels
    const clusterName = (id) => data.clusters?.find(c => c.id === id)?.name || 'removed cluster'
    const failure = (f) => `${data.channels.find(c => c.id === f.id)?.name || 'deleted channel'}: ${f.error}`
    const esc = rules?.escalation || { enabled: false, afterMinutes: 15, channelIds: [] }
    const setEsc = (p) => setRules(r => ({ ...r, escalation: { ...esc, ...p } }))
    const chip = (on, tone = 'sky') => `px-2.5 py-1 rounded-lg border text-[11px] font-bold ${on ? (tone === 'red' ? 'border-red-400/50 bg-red-500/10 text-white' : 'border-sky-500/50 bg-sky-500/10 text-white') : 'border-white/10 text-slate-400 hover:bg-white/5'}`
    const addChannel = (k, t) => {
        if (!plan.channelTypes.includes(k)) return setNotice({ ok: false, upgrade: true, msg: `${t.label} alerts are part of Pro. On Free you can use one Telegram, email or webhook channel.` })
        if (full) return setNotice({ ok: false, upgrade: true, msg: `The Free plan includes ${plan.maxChannels} alert channel — remove the existing one first, or upgrade to Pro for more.` })
        setForm({ type: k, name: t.label, config: {}, enabled: true, routing: { clusters: [], minSeverity: 'info' } })
    }

    return (
        <div className="space-y-6">
            {question}
            {error && <LoadError what="Could not refresh the alerts" error={error} onRetry={load} busy={loading} />}
            {!plan.paid && (
                <div className="relative overflow-hidden rounded-2xl border border-blue-400/20 bg-gradient-to-r from-blue-500/10 via-indigo-500/5 to-violet-500/10 p-4 flex flex-wrap items-center gap-4">
                    <Sparkles className="w-5 h-5 text-blue-300 shrink-0" />
                    <div className="min-w-0 flex-1 text-sm">
                        <p className="font-semibold text-white">Free plan alerts</p>
                        <p className="text-xs text-slate-300 mt-0.5">
                            {plan.maxChannels} channel (Telegram, email or webhook) · critical alerts and their recovery (node, control plane or cluster down, Gateway Agent offline / back online, failed backups / upgrades) · {plan.emailsToday || 0}/{plan.emailPerDay} alert emails today
                        </p>
                    </div>
                    <Link to="/pricing" className="kz-btn-primary !py-2">Upgrade for all alerts</Link>
                </div>
            )}
            <div className="glass rounded-2xl border border-white/8 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3 flex-1 min-w-[15rem]">
                        <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20"><Bell className="w-5 h-5 text-blue-400" /></div>
                        <div>
                            <h3 className="text-lg font-black text-white">Alert channels</h3>
                            <p className="text-xs text-slate-500">Where KubeEZ tells your team about incidents, failed backups, upgrades and offline agents</p>
                        </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 md:justify-end">
                        {Object.entries(data.types).map(([k, t]) => {
                            const M = TYPE_META[k]
                            return (
                                <button key={k} onClick={() => addChannel(k, t)}
                                    title={!plan.channelTypes.includes(k) ? 'Pro' : full ? 'Free includes one channel' : ''}
                                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.07] text-[11px] font-bold ${plan.channelTypes.includes(k) && !full ? 'text-slate-200' : 'text-slate-500'}`}>
                                    {plan.channelTypes.includes(k) ? <Plus className="w-3 h-3" /> : <Lock className="w-3 h-3 text-amber-300" />}<M.Icon className={`w-3.5 h-3.5 ${M.color}`} /> {t.label}
                                    {!plan.channelTypes.includes(k) && <span className="ml-0.5 rounded px-1 text-[9px] text-amber-300 bg-amber-500/10">PRO</span>}
                                </button>
                            )
                        })}
                    </div>
                </div>

                {notice && (
                    <div className={`mb-4 flex items-start gap-2 rounded-xl p-3 text-xs ${notice.ok ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300' : 'bg-red-500/10 border border-red-500/20 text-red-300'}`}>
                        {notice.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}<span className="flex-1">{notice.msg}{notice.upgrade && <> <Link to="/pricing" className="font-bold underline">See Pro</Link></>}</span>
                        <button onClick={() => setNotice(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
                    </div>
                )}
                {!data.linksConfigured && selfHosted && <p className="mb-3 text-[11px] text-slate-500">Tip: set KUBEEZ_PUBLIC_URL on the server so alerts link straight to the cluster in KubeEZ.</p>}

                {!data.channels.length ? (
                    <div className="py-10 text-center rounded-xl border border-dashed border-white/10">
                        <Bell className="w-9 h-9 text-slate-700 mx-auto mb-2" />
                        <p className="text-sm text-slate-400">No alert channels yet.</p>
                        <p className="text-xs text-slate-600 mt-1">Add Telegram, Slack, Teams, WhatsApp, email or a webhook above.</p>
                    </div>
                ) : (
                    <div className="grid md:grid-cols-2 gap-3">
                        {data.channels.map(c => {
                            const M = TYPE_META[c.type] || TYPE_META.webhook
                            return (
                                <div key={c.id} className={`min-w-0 rounded-xl border p-3.5 ${c.locked ? 'border-amber-400/20 bg-amber-500/[0.03]' : c.enabled ? 'border-white/10 bg-white/[0.02]' : 'border-white/5 bg-white/[0.01]'}`}>
                                    {c.locked && <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-300"><Lock className="w-3 h-3" /> Not on the Free plan — paused. <Link to="/pricing" className="underline">Upgrade</Link> or delete it.</p>}
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-40">
                                            <div className="p-2 rounded-lg bg-black/30 border border-white/5"><M.Icon className={`w-4 h-4 ${M.color}`} /></div>
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-white truncate">{c.name}{!c.enabled && <span className="ml-1.5 rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">paused</span>}</p>
                                                <p className="text-[11px] text-slate-500 truncate">{data.types[c.type]?.label} · {Object.values(c.config).filter(Boolean).slice(0, 2).join(' · ')}</p>
                                            </div>
                                        </div>
                                        <div className="flex gap-1 shrink-0">
                                            <button onClick={() => call(`test-${c.id}`, 'POST', `/api/notifications/channels/${c.id}/test`, null, `Test sent to ${c.name}.`)} disabled={busy === `test-${c.id}` || c.locked}
                                                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold disabled:opacity-50">
                                                {busy === `test-${c.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />} Test
                                            </button>
                                            <button onClick={() => setForm({ id: c.id, type: c.type, name: c.name, config: Object.fromEntries(Object.entries(c.config).map(([k, v]) => [k, data.types[c.type].secret.includes(k) ? '' : v])), enabled: c.enabled, routing: c.routing || { clusters: [], minSeverity: 'info' } })}
                                                aria-label={`Edit ${c.name}`} title="Edit" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5"><Pencil className="w-3 h-3" /></button>
                                            <button onClick={() => call(`tog-${c.id}`, 'PUT', `/api/notifications/channels/${c.id}`, { enabled: !c.enabled }, c.enabled ? `${c.name} is paused.` : `${c.name} is on again.`)} disabled={busy === `tog-${c.id}` || c.locked}
                                                aria-label={`${c.enabled ? 'Pause' : 'Resume'} ${c.name}`} title={c.enabled ? 'Pause' : 'Resume'} className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5"><Power className="w-3 h-3" /></button>
                                            <button onClick={() => remove(c)} disabled={busy === `del-${c.id}`}
                                                aria-label={`Delete ${c.name}`} className="p-1.5 rounded-lg border border-white/10 text-slate-400 hover:text-red-300 hover:bg-red-500/10"><Trash2 className="w-3 h-3" /></button>
                                        </div>
                                    </div>
                                    {plan.rules && c.routing && (c.routing.clusters.length > 0 || c.routing.minSeverity !== 'info') && (
                                        <div className="mt-2 flex flex-wrap gap-1">
                                            {c.routing.clusters.length > 0 && <span className="kz-chip !text-[10px]">{c.routing.clusters.map(clusterName).join(', ')}</span>}
                                            {c.routing.minSeverity !== 'info' && <span className="kz-chip !text-[10px]">{c.routing.minSeverity === 'critical' ? 'critical only' : 'warning and up'}</span>}
                                        </div>
                                    )}
                                    {c.lastResult && (
                                        <p className={`mt-2 text-[11px] break-words ${c.lastResult.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                                            {c.lastResult.ok ? '✓ Last delivery worked' : `✗ Last delivery failed: ${c.lastResult.error}`} · {fmt(c.lastResult.at)}
                                        </p>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>

            {/* Rules */}
            {rules && !plan.rules && (
                <div className="glass rounded-2xl border border-white/8 p-6">
                    <div className="flex items-center gap-2"><h3 className="text-lg font-black text-white">What to alert on</h3><span className="rounded px-1.5 py-0.5 text-[10px] font-bold text-amber-300 bg-amber-500/10">PRO</span></div>
                    <p className="text-xs text-slate-400 mt-1">On Free: every <b className="text-slate-200">critical</b> alert and its recovery, at any hour, the same alert at most every 15 minutes, a Gateway Agent reported after 2 minutes away. With Pro you choose the alert types (warnings, recoveries, finished upgrades…), quiet hours, the cooldown, which channel gets which cluster, and escalation when nobody reacts.</p>
                    <Link to="/pricing" className="inline-flex mt-3 kz-btn-ghost !py-2 !text-xs"><Lock className="w-3.5 h-3.5" /> Unlock with Pro</Link>
                </div>
            )}
            {rules && plan.rules && (
                <div className="glass rounded-2xl border border-white/8 p-6">
                    <h3 className="text-lg font-black text-white mb-1">What to alert on</h3>
                    <p className="text-xs text-slate-500 mb-4">Applies to every channel of the workspace.</p>
                    <div className="grid md:grid-cols-2 gap-2 mb-5">
                        {Object.entries(data.events).map(([k, label]) => (
                            <label key={k} className="flex items-center gap-2.5 rounded-xl border border-white/8 bg-white/[0.02] px-3 py-2.5 text-xs text-slate-300 cursor-pointer">
                                <input type="checkbox" checked={!!rules.events[k]} onChange={e => setRules(r => ({ ...r, events: { ...r.events, [k]: e.target.checked } }))} /> {label}
                            </label>
                        ))}
                    </div>
                    <div className="grid md:grid-cols-2 gap-4">
                        <div className="min-w-0 rounded-xl border border-white/8 bg-white/[0.02] p-3.5">
                            <label className="flex items-center gap-2 text-sm font-bold text-white mb-2 cursor-pointer">
                                <input type="checkbox" checked={rules.quietHours.enabled} onChange={e => setRules(r => ({ ...r, quietHours: { ...r.quietHours, enabled: e.target.checked } }))} />
                                <Moon className="w-4 h-4 text-indigo-300" /> Quiet hours
                            </label>
                            <p className="text-[11px] text-slate-500 mb-2">Only critical alerts (node or control plane down, failures) go out during these hours. The others are held and arrive as <b className="text-slate-300">one summary</b> when quiet hours end.</p>
                            <div className="flex items-center gap-2 text-xs text-slate-300 [&>input]:min-w-0 [&>input]:flex-1">
                                <input type="time" aria-label="Quiet hours start" value={rules.quietHours.start} onChange={e => setRules(r => ({ ...r, quietHours: { ...r.quietHours, start: e.target.value } }))} className={`${input} !py-1.5 !w-36`} />
                                to
                                <input type="time" aria-label="Quiet hours end" value={rules.quietHours.end} onChange={e => setRules(r => ({ ...r, quietHours: { ...r.quietHours, end: e.target.value } }))} className={`${input} !py-1.5 !w-36`} />
                            </div>
                            <select aria-label="Time zone" value={rules.quietHours.timezone} onChange={e => setRules(r => ({ ...r, quietHours: { ...r.quietHours, timezone: e.target.value } }))} className={`${input} !py-1.5 mt-2`}>
                                {zones(rules.quietHours.timezone).map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
                            </select>
                            {rules.quietHours.enabled && rules.quietHours.start === rules.quietHours.end && <p className="mt-1.5 text-[11px] text-red-300">Start and end are the same time — quiet hours would never apply.</p>}
                            {rules.quietHours.enabled && <p className="mt-1.5 text-[11px] text-slate-500">Now in {rules.quietHours.timezone.replace(/_/g, ' ')}: {nowIn(rules.quietHours.timezone)}</p>}
                        </div>
                        <div className="min-w-0 rounded-xl border border-white/8 bg-white/[0.02] p-3.5">
                            <p className="flex items-center gap-2 text-sm font-bold text-white mb-2"><Clock className="w-4 h-4 text-amber-300" /> Don't repeat the same alert for</p>
                            <div className="flex items-center gap-2 text-xs text-slate-300 [&>input]:min-w-0 [&>input]:flex-1">
                                <input type="number" min="0" max="1440" aria-label="Cooldown minutes" value={rules.cooldownMinutes} onChange={e => setRules(r => ({ ...r, cooldownMinutes: e.target.value }))} className={`${input} !py-1.5 !w-24`} /> minutes
                            </div>
                            <p className="mt-2 text-[11px] text-slate-500">{Number(rules.cooldownMinutes) === 0 ? 'Every repeat is sent.' : 'The same alert for the same cluster is sent at most once in this time. Different problems are never held back.'}</p>
                            <p className="flex items-center gap-2 text-sm font-bold text-white mt-4 mb-2"><Clock className="w-4 h-4 text-blue-300" /> Report a Gateway Agent offline after</p>
                            <div className="flex items-center gap-2 text-xs text-slate-300 [&>input]:min-w-0 [&>input]:flex-1">
                                <input type="number" min="1" max="60" aria-label="Gateway Agent offline minutes" value={rules.agentOfflineMinutes ?? 2} onChange={e => setRules(r => ({ ...r, agentOfflineMinutes: e.target.value }))} className={`${input} !py-1.5 !w-24`} /> minutes
                            </div>
                            <p className="mt-2 text-[11px] text-slate-500">Shorter drops (restarts, network blips) stay quiet. “Back online” follows when it reconnects.</p>
                        </div>
                    </div>
                    <div className="mt-4 rounded-xl border border-white/8 bg-white/[0.02] p-3.5">
                        <label className="flex items-center gap-2 text-sm font-bold text-white cursor-pointer">
                            <input type="checkbox" checked={esc.enabled} onChange={e => setEsc({ enabled: e.target.checked })} />
                            <Siren className="w-4 h-4 text-red-300" /> Escalate critical alerts nobody acknowledges
                        </label>
                        <p className="mt-1 text-[11px] text-slate-500">A critical incident or offline Gateway Agent that is not acknowledged, muted or fixed in time is sent again, marked <b className="text-slate-300">ESCALATED</b>, to the channels chosen here (e.g. the team lead), once. Quiet hours and routing do not apply to it.</p>
                        {esc.enabled && (<>
                            <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-300">
                                after <input type="number" min="5" max="240" aria-label="Escalate after minutes" value={esc.afterMinutes} onChange={e => setEsc({ afterMinutes: e.target.value })} className={`${input} !py-1.5 !w-24`} /> minutes, to
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {data.channels.length ? data.channels.map(c => {
                                    const on = esc.channelIds.includes(c.id)
                                    return <button key={c.id} type="button" onClick={() => setEsc({ channelIds: on ? esc.channelIds.filter(x => x !== c.id) : [...esc.channelIds, c.id] })} className={chip(on, 'red')}>{on && '✓ '}{c.name}</button>
                                }) : <span className="text-[11px] text-slate-500">Add a channel first.</span>}
                            </div>
                        </>)}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-3 mt-4">
                        {rulesMsg && <span className={`text-xs ${rulesMsg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{rulesMsg.ok ? '✓ ' : ''}{rulesMsg.msg}</span>}
                        {!rulesMsg && rulesDirty && <span className="text-xs text-amber-300">Unsaved changes</span>}
                        {rulesDirty && <button onClick={() => { setRules(data.rules); setRulesMsg(null) }} className="px-3 py-2.5 rounded-xl border border-white/10 text-slate-300 text-xs font-bold hover:bg-white/5">Discard</button>}
                        <button onClick={saveRules} disabled={busy === 'rules' || !rulesDirty}
                            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black disabled:opacity-40">
                            {busy === 'rules' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />} Save rules
                        </button>
                    </div>
                </div>
            )}

            {/* History */}
            <div className="glass rounded-2xl border border-white/8 p-6">
                <div className="flex items-center justify-between gap-3 mb-3">
                    <h3 className="flex items-center gap-2 text-lg font-black text-white"><History className="w-5 h-5 text-slate-400" /> Recent alerts</h3>
                    <button type="button" onClick={load} disabled={loading} aria-label="Refresh" className="kz-btn-ghost !py-1.5 !px-2"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                </div>
                {!data.history.length ? <p className="text-xs text-slate-500">Nothing sent yet.</p> : (
                    <ul className="space-y-1.5 max-h-96 overflow-y-auto">
                        {data.history.map((h, i) => (
                            <li key={i} className="rounded-lg bg-white/[0.02] border border-white/5 px-3 py-2 text-[11px]">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                    <span className="min-w-0 break-words"><span aria-hidden="true" className={SEV[h.severity] || 'text-slate-300'}>●</span> <span className="text-white">{h.title}</span>{h.clusterName ? <span className="text-slate-500"> · {h.clusterName}</span> : null}</span>
                                    <span className={h.failures?.length ? 'text-red-300' : 'text-slate-500'}>{h.outcome} · {fmt(h.at)}</span>
                                </div>
                                {h.failures?.map((f, j) => <p key={j} className="mt-0.5 text-red-300 break-words">{failure(f)}</p>)}
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {/* Add / edit dialog */}
            {form && (
                <Dialog title={`${form.id ? 'Edit' : 'Add'} ${data.types[form.type].label}`} icon={TYPE_META[form.type].Icon} busy={busy === 'save'} keepOpen={() => form.dirty} onClose={() => setForm(null)} footer={<>
                    <button type="button" onClick={() => setForm(null)} disabled={busy === 'save'} className="kz-btn-ghost !py-2 !text-xs">Cancel</button>
                    <button type="submit" form="ch-form" disabled={busy === 'save'} className="kz-btn-primary !py-2 !text-xs">{busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />} Save</button>
                </>}>
                    <form id="ch-form" onSubmit={e => { e.preventDefault(); saveForm() }} onInput={() => !form.dirty && setForm(f => ({ ...f, dirty: true }))}>
                        <p className="text-[11px] text-slate-400 mb-4 leading-relaxed">{TYPE_META[form.type].help}</p>
                        {form.type === 'email' && !data.emailConfigured && <p className="mb-3 text-[11px] text-amber-300">The server has no SMTP settings yet — email alerts will fail until SMTP_HOST / SMTP_USER / SMTP_PASS are set.</p>}
                        <label className="kz-label" htmlFor="ch-name">Name</label>
                        <input id="ch-name" className={`${input} mb-3`} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                        {(form.type === 'telegram' ? ['botToken', 'chatId'] : data.types[form.type].fields).map(k => {
                            const secret = data.types[form.type].secret.includes(k)
                            return (
                                <div key={k} className="mb-3">
                                    <label className="kz-label" htmlFor={`ch-${k}`}>{FIELD_LABEL[k] || k}</label>
                                    <input id={`ch-${k}`} type={secret ? 'password' : 'text'} autoComplete="off" className={input}
                                        placeholder={secret && form.id ? 'unchanged' : (FIELD_HINT[k]?.[form.type] || '')}
                                        value={form.config[k] || ''} onChange={e => setForm(f => ({ ...f, config: { ...f.config, [k]: e.target.value } }))} />
                                    {form.type === 'telegram' && k === 'chatId' && <TelegramChatFinder form={form} setForm={setForm} />}
                                </div>
                            )
                        })}
                        <div className="mb-3 rounded-xl border border-white/8 bg-white/[0.02] p-3">
                            <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500">Receives {!plan.rules && <span className="rounded px-1 text-[9px] text-amber-300 bg-amber-500/10">PRO</span>}</p>
                            {!plan.rules ? <p className="mt-1 text-[11px] text-slate-500">Every critical alert of every cluster. With Pro you can send only some clusters or severities here, e.g. production criticals to on-call and the rest to a team chat.</p> : (() => {
                                const r = form.routing || { clusters: [], minSeverity: 'info' }
                                const setR = (p) => setForm(f => ({ ...f, routing: { ...r, ...p } }))
                                return (<>
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                        {[['info', 'Everything'], ['warning', 'Warnings and critical'], ['critical', 'Critical only']].map(([v, l]) => (
                                            <button key={v} type="button" onClick={() => setR({ minSeverity: v })} className={chip(r.minSeverity === v)}>{l}</button>
                                        ))}
                                    </div>
                                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                                        <button type="button" onClick={() => setR({ clusters: [] })} className={chip(!r.clusters.length)}>All clusters</button>
                                        {(data.clusters || []).map(c => {
                                            const on = r.clusters.includes(c.id)
                                            return <button key={c.id} type="button" onClick={() => setR({ clusters: on ? r.clusters.filter(x => x !== c.id) : [...r.clusters, c.id] })} className={chip(on)}>{on && '✓ '}{c.name}</button>
                                        })}
                                    </div>
                                    <p className="mt-2 text-[11px] text-slate-500">Alerts that belong to no cluster (Gateway Agent, config backups) always arrive. “Fixed / back online” counts as critical.</p>
                                </>)
                            })()}
                        </div>
                        {notice && !notice.ok && <p role="alert" className="mb-1 text-xs text-red-300 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{notice.msg}</p>}
                    </form>
                </Dialog>
            )}
        </div>
    )
}
