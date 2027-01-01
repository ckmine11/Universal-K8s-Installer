// ChatOps — ask KubeEZ from Telegram or Slack (or Ask AI in the web app), in
// English, Hindi or Hinglish; the answer is always in clear English:
//   "status" / "sab theek hai?"           clusters, risk, open problems
//   "incidents" / "kya problem hai"       the open problems, numbered
//   "why 2" / "2 kyu hua"                 the AI explanation of problem 2
//   "what changed prod 6h" / "kya badla"  the change timeline, summarised
//   "fix 2" / "2 theek karo"              the suggested fix with its dry-run —
//                                         applied only in KubeEZ (a link)
//   "web-2 ka log check karo" / "why is api crashing"  a pod or app looked
//                                         into: logs, describe, events → the
//                                         problem, the cause, the fix (a fix
//                                         KubeEZ can run is previewed; applied
//                                         from the web app with its permissions)
//   "kitne namespace hain" / "failing pods" what is in a cluster — answered by
//                                         KubeEZ from the live cluster, no AI
//   anything else                         answered by AI from the live facts
// Read-only from chat: nothing changes a cluster — except a deploy an admin
// allowed for that channel, confirmed with a code (services/chatDeploy.js).
// Off until an admin turns it on for a channel; only that channel's own chat;
// 20 questions an hour.
import { incidentDetector } from '../incidentDetector.js'
import { clusterStore } from '../clusterStore.js'
import { auditLog } from '../auditLog.js'
import { label as reasonLabel } from '../../config/incidentCatalog.js'
import { aiStore } from './aiStore.js'
import { ask, AiUnavailable, routeFor } from './engine.js'
import { explainIncidentFull, onCluster } from './incidentExplain.js'
import { collectChanges, changesText } from './changes.js'
import { summarizeChanges } from './doctor.js'
import { planAction } from './actions.js'
import { riskScore, cachedSnapshot } from './risk.js'
import { visibleClusters } from './insights.js'
import { canOn, accessOn, nsMatches, kubeLevelOn } from '../accessControl.js'
import { neverInstalled } from '../../utils/clusterState.js'
import { snapshotOf, peekSnapshot, limitSnapshot, queryOf, answerQuery, snapshotText } from './clusterQuery.js'
import { DIAG, targetOf, podIncident, podEvidence, quickDiagnosis, logTail, describeCmd } from './podDoctor.js'
import { explainIncident } from './doctor.js'
import { CATALOG } from '../../config/incidentCatalog.js'
import { suggest as suggestRunbook } from './runbooks.js'

const CLOSED = new Set(['resolved', 'cleared'])
const RATE = 20, RATE_MS = 3600e3
const publicUrl = () => (process.env.KUBEEZ_PUBLIC_URL || process.env.FRONTEND_URL || '').replace(/\/+$/, '')
const link = (path) => publicUrl() ? `${publicUrl()}${path}` : null

export const CHAT_SYSTEM = [
    'You are KubeEZ AI, an expert Kubernetes, cloud and DevOps engineer inside the KubeEZ console. Answer the way the best assistants (Claude, ChatGPT) do: complete, accurate, clearly structured and easy to act on.',
    '1. A question about the user\'s clusters — namespaces, pods, nodes, apps, services, problems, versions, counts, health: the live facts given to you contain the answer. Answer from them, quote the real names and numbers, and never invent ones that are not there. When a block says "KubeEZ counted", use exactly that number and those names. Never say the data does not contain it when it is there; if something is genuinely missing, say exactly what and how to get it.',
    '2. Any other question — Kubernetes in general, DevOps, cloud, Linux, code, or any topic: answer fully from your own knowledge. Never refuse because it is not about the clusters.',
    'How to answer: start with the direct answer in the first line or two, then the detail that makes it useful — the why, the exact commands or YAML, what to check next. Match the depth to the question: a quick fact gets a short answer; "how", "why", "explain", troubleshooting and setup questions get a thorough one with steps. Use Markdown: short headings for longer answers, numbered steps for procedures, bullet lists, tables when comparing things or listing resources, and fenced code blocks with a language (bash, yaml, json) for every command and manifest. Bold the key names and values.',
    'Never claim you changed anything — from here you can only explain and suggest. Open problems are numbered: the user can reply "why N" for the cause or "fix N" for a fix.'
].join('\n')

// ── answers are always in English (questions may be English, Hindi or Hinglish) ──
const L = { looking: '🔎 Looking into it…', none: '✅ No open problems.', limit: (m) => `Too many questions — try again in ${m} min.`, off: 'KubeEZ AI is turned off for this workspace (AI settings).', noEngine: 'Please connect an AI model first. Ask AI answers through the AI connected to this workspace, and none is connected yet. An admin can connect one in AI settings → Connect AI — any model: Claude, Gemini, OpenAI, OpenRouter, Groq…, or your own offline model (Ollama, LM Studio, vLLM…). Then ask again.', aiDown: (why) => `The AI did not answer this time${why ? ` (${why})` : ''}. Please try again in a moment, or check the engine in AI settings.`, unknownN: (n) => `There is no problem #${n} — send "incidents" for the list.`, openIn: 'Open in KubeEZ to preview and apply:', noFix: 'No fix KubeEZ can run for this one — the steps above are for a person.' }

// ── what was asked ──
export function intentOf(raw) {
    const text = String(raw || '').trim().replace(/^\/(ask|kubeez)(@\w+)?\s*/i, '').replace(/^@\w+\s*/, '').trim()
    const t = text.toLowerCase()
    // "why 2", "#2" — not the 2 in a pod name like "web-2"
    const num = (t.match(/(?:^|[^\w.-])#?(\d{1,2})(?![\w.-])/) || [])[1]
    if (!t || /^\/?(help|start|madad)\b|kya kar sakte|what can you do|मदद/.test(t)) return { kind: 'help', text }
    if (num && /\b(fix|theek karo|thik karo|sudharo|sahi karo)\b|ठीक करो/.test(t)) return { kind: 'fix', n: Number(num), text }
    if (num && /\b(why|explain|kyu|kyun|kyon|kyo|samjhao|batao|reason|wajah)\b|क्यों|समझाओ/.test(t)) return { kind: 'explain', n: Number(num), text }
    if (/what changed|\bchanges?\b|kya badla|badlav|kya change|क्या बदला/.test(t)) {
        const h = t.match(/(\d{1,3})\s*(h|hr|hours?|ghante)\b/) ? Number(t.match(/(\d{1,3})\s*(h|hr|hours?|ghante)\b/)[1]) : t.match(/(\d{1,2})\s*(d|days?|din)\b/) ? Number(t.match(/(\d{1,2})\s*(d|days?|din)\b/)[1]) * 24 : 24
        return { kind: 'changes', hours: Math.min(168, Math.max(1, h)), text }
    }
    if (/\b(incidents?|problems?|issues?|alerts?|dikkat|gadbad)\b|kya (problem|dikkat|gadbad)|समस्या/.test(t)) return { kind: 'incidents', text }
    if (/\b(status|health|haal)\b|sab (theek|thik|ok|badhiya)|kaisa (hai|chal)|how (is|are) (the |my )?(cluster|everything)|सब ठीक/.test(t)) return { kind: 'status', text }
    return { kind: 'ask', text }
}

// A question about Kubernetes / DevOps in general, not about this workspace's clusters:
// it needs no live cluster read. Anything that sounds like "my / our / the cluster",
// asks for live state, or names a cluster is read live as before.
const LIVE = /\b(my|mine|our|ours|mere|meri|mera|hamare|hamara|hamari|apne|apna|apni|this cluster|the cluster|clusters?|running|deployed|status|health|healthy|crash\w*|failing|failed|down|logs?|events?|how many|kitne|kitna|kitni|which|kaun\w*|list|show|dikha\w*|batao|current|right now|abhi|open problems?|incidents?|alerts?|restarts?|pending|not ready|pods?|nodes?|namespaces?|deployments?|services?|ingress\w*|pvcs?|usage|cpu|memory)\b/i
const GENERAL = /^\s*(what is|what are|what's|whats|why do|why does|why is|how do|how does|how to|how can|explain|difference|compare|vs\b|when should|should i|best practices?|tutorial|example of|write|create a|generate|give me|can you explain|tell me about|define|kya hai|kya hota|kaise|samjhao|batao ki)/i
export function isGeneralQuestion(text, clusters = []) {
    const t = String(text || '').toLowerCase()
    if (clusters.some(c => c.clusterName && t.includes(String(c.clusterName).toLowerCase()))) return false
    // Hinglish puts the question word last: "ingress kya hota hai", "helm chart kaise banaye"
    if (!GENERAL.test(t) && !/(kya (hota|hoti|hote) (hai|h)|kya (hai|h)|kaise (kare|karen|karte|banaye|banate|likhe|likhte|use kare)|samjhao|ka matlab|difference between)/.test(t)) return false
    // "how do I fix my pod", "what is wrong with the cluster" → live; "what is a pod" → general
    return !/\b(my|mine|our|ours|mere|meri|mera|hamare|hamara|hamari|apne|apna|apni|this cluster|the cluster|is wrong|went wrong|failing|crash\w*|down|not ready|pending|right now|abhi|current)\b/i.test(t)
}

// ── per chat: the numbered list and the rate limit ──
const chats = new Map()   // chatKey → { list: [incidentId], at, asked: [ts], history: [{ role, content }], lastTarget, lastAt }
const chatState = (k) => { let c = chats.get(k); if (!c) { c = { list: [], at: 0, asked: [], history: [], lastTarget: null, lastAt: 0 }; chats.set(k, c) } return c }
// a conversation is remembered for follow-up questions ("show its logs") — the last 8 messages, 2 hours
const MEMORY_TURNS = 8, MEMORY_MS = 2 * 3600e3
/** "Clear" — the conversation and what it was about are forgotten. */
export function resetChat(k) { const c = chats.get(k); if (c) { c.history = []; c.lastTarget = null } }
// "show its logs", "uska fix kya hai" — about the pod / app the conversation was about
const REFERS = /\b(it|its|it's|that|this|same|the pod|the app|the deployment|uska|uske|uski|iska|iske|iski|isko|usko|ise|use|ye|yeh|wo|woh|vo)\b/

// a scope is { orgId } for a team chat (the whole workspace, like its alerts) or
// { orgId, user, visible } in the web app (only what that member may see)
const mayView = (sc, i) => !sc.visible || sc.visible.some(c => c.id === i.clusterId && canOn(sc.user, 'incident:view', c))
const openIncidents = (sc) => incidentDetector.getIncidents()
    .filter(i => i.orgId === sc.orgId && !CLOSED.has(i.status) && !i.causedBy && mayView(sc, i))
    .sort((a, b) => (a.severity === 'critical' ? 0 : 1) - (b.severity === 'critical' ? 0 : 1) || b.lastSeen.localeCompare(a.lastSeen))
const sev = (i) => i.severity === 'critical' ? '🔴' : i.severity === 'info' ? '🔵' : '🟠'
const RISK = { low: '🟢', medium: '🟡', high: '🔴' }

async function clustersOf(sc) { return (sc.visible || (await clusterStore.getClusters().catch(() => [])).filter(c => c.orgId === sc.orgId)).filter(c => !neverInstalled(c)) }   // a failed upgrade still leaves a running cluster
const findCluster = (clusters, text) => clusters.find(c => new RegExp(`\\b${String(c.clusterName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) || (clusters.length === 1 ? clusters[0] : null)

function listText(sc, state) {
    const list = openIncidents(sc).slice(0, 10)
    state.list = list.map(i => i.id); state.at = Date.now()
    if (!list.length) return L.none
    return list.map((i, n) => `${n + 1}. ${sev(i)} ${reasonLabel(i.reason)} — ${i.clusterName}: ${i.namespace ? `${i.namespace}/` : ''}${i.target}`).join('\n') +
        '\n\nSend "why 1" for the cause, "fix 1" for a fix.'
}

async function statusReply(sc, state) {
    const clusters = await clustersOf(sc)
    if (!clusters.length) return { reply: 'No clusters yet.' }
    const mon = incidentDetector.getMonitoring()
    const lines = clusters.map(c => {
        const inc = incidentDetector.getIncidents().filter(i => i.clusterId === c.id && !CLOSED.has(i.status) && !i.causedBy && mayView(sc, i))
        const m = mon.find(x => x.clusterId === c.id)
        const r = riskScore({ cluster: c, incidents: inc, monitoring: m ? { watched: true, connected: m.connected } : { watched: false }, snapshot: cachedSnapshot(c.id), offsite: undefined, compliance: null })
        return `${RISK[r.level]} ${c.clusterName} — health ${r.score}/100 (${r.level} risk), ${inc.length} open${r.factors[0] ? ` · ${r.factors[0].label}` : ''}`
    })
    return { reply: `${lines.join('\n')}\n\n${listText(sc, state)}` }
}

const pick = (sc, state, n) => {
    if (!state.list.length || Date.now() - state.at > 3600e3) listTextSilently(sc, state)
    const id = state.list[n - 1]
    return id ? incidentDetector.find(id) : null
}
function listTextSilently(sc, state) { state.list = openIncidents(sc).slice(0, 10).map(i => i.id); state.at = Date.now() }

// a member limited to some namespaces sees only those (team chats see the workspace, like its alerts)
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('the cluster did not answer in time')), ms).unref?.())])
const nsFilter = (sc, u, c) => { if (!sc.user) return null; const p = accessOn(u, c).namespaces; return p ? (ns) => nsMatches(p, ns) : null }

const user = (orgId, who, source) => ({ id: `chat:${source}`, username: `${who} (${source})`, orgId, role: 'viewer' })

/**
 * One message from a chat. → { reply, progress? } — progress is sent first when
 * the answer takes a while (an AI call).
 * ctx: { orgId, chatKey, who, source: 'Telegram' | 'Slack', text, send?(progressText) }
 */
export async function handleChat(ctx) {
    // "deploy web 1.4.2 to staging" / "confirm 4821" — only in a team chat, works without an AI
    if (ctx.channelId && ctx.source !== 'Web') {
        const { handleDeployChat } = await import('../chatDeploy.js')
        const d = await handleDeployChat(ctx)
        if (d) return d
    }
    const state = chatState(ctx.chatKey)
    if (Date.now() - state.lastAt > MEMORY_MS) { state.history = []; state.lastTarget = null }
    const r = await answer(ctx)
    if (r?.remember !== false && r?.engine && r.reply) {
        state.history.push({ role: 'user', content: String(ctx.text).slice(0, 4000) }, { role: 'assistant', content: String(r.reply).slice(0, 8000) })
        state.history = state.history.slice(-MEMORY_TURNS)
    }
    state.lastAt = Date.now()
    delete r?.remember
    // Telegram and Slack show plain text: the AI's Markdown made readable there
    if (r?.reply && ctx.source !== 'Web') r.reply = toPlain(r.reply)
    return r
}
/** Markdown → readable plain text (for chat apps): no **, #, code fences or table pipes. */
export function toPlain(md) {
    const out = []
    for (const l of String(md).split('\n')) {
        if (/^\s*```/.test(l)) continue
        if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l)) continue
        let t = l
        if (/^\s*\|.*\|\s*$/.test(t)) t = t.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()).join(' · ')
        t = t.replace(/^\s*#{1,4}\s+/, '').replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (m, a, b) => a || b).replace(/`([^`\n]+)`/g, '$1')
        out.push(t)
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
async function answer(ctx) {
    const { orgId, chatKey, who, source } = ctx
    const intent = intentOf(ctx.text)
    const s = aiStore.get(orgId)
    const state = chatState(chatKey)
    state.asked = state.asked.filter(t => Date.now() - t < RATE_MS)
    const sc = ctx.user ? { orgId, user: ctx.user, visible: await visibleClusters(ctx.user) } : { orgId }
    if (state.asked.length >= (ctx.rate || RATE)) return { reply: L.limit(Math.ceil((RATE_MS - (Date.now() - state.asked[0])) / 60e3)) }
    state.asked.push(Date.now())
    auditLog.record({ orgId, actor: { username: `${who} (${source})` }, action: 'ai.chatops', detail: `${intent.kind}: ${String(intent.text).slice(0, 120)}` })
    const u = ctx.user || user(orgId, who, source)
    if (intent.kind === 'help') return { reply: helpText() }
    // every answer comes from the AI connected to the workspace
    if (!s.enabled) return { reply: L.off }
    if (!routeFor(orgId, 'chat').length) return { reply: L.noEngine, needsAi: true }

    try {
        switch (intent.kind) {
            case 'explain': case 'fix': {
                const inc = pick(sc, state, intent.n)
                if (!inc) return { reply: L.unknownN(intent.n) }
                const cluster = (await clustersOf(sc)).find(c => c.id === inc.clusterId)
                if (!cluster) return { reply: L.unknownN(intent.n) }
                await ctx.send?.(L.looking)
                const out = await explainIncidentFull(u, inc, cluster)
                const a = out.answer
                const head = `${sev(inc)} ${reasonLabel(inc.reason)} — ${inc.clusterName}: ${inc.namespace ? `${inc.namespace}/` : ''}${inc.target}`
                const body = [head, '', a.summary, a.cause ? `→ ${a.cause}` : '', a.change ? `Δ ${a.change}` : '', ...(a.fix || []).slice(0, 3).map((x, i) => `${i + 1}. ${x}`), a.blockedSteps?.length ? `⚠ ${a.blockedSteps.length} dangerous step(s) removed by KubeEZ.` : ''].filter(Boolean)
                const engine = out.engine ? { provider: out.engine.provider, model: out.engine.model } : null
                if (intent.kind === 'explain') return { reply: [...body, '', link(`/incidents?open=${inc.id}`) || ''].filter(Boolean).join('\n'), engine }
                // fix: the dry-run of the suggested (or learned) fix — applied only in KubeEZ
                const spec = a.action || (out.runbook && out.allowedActions?.find(x => x.type === out.runbook.action.type))
                if (!spec) return { reply: [...body, '', L.noFix].join('\n'), engine }
                const plan = await onCluster(cluster, (ssh) => planAction(ssh, spec)).catch(e => ({ blocked: e.message }))
                return { reply: [head, '', `🛠 ${plan.title || `${spec.type} ${spec.kind}/${spec.name}`}`, plan.change || '', plan.blocked ? `⛔ ${plan.blocked}` : plan.dryRun ? `${plan.dryRun.ok ? '✅' : '❌'} dry-run ${plan.dryRun.ok ? 'passed' : 'failed'}` : '', plan.undo?.text ? `↩ ${plan.undo.text}` : '', '', L.openIn, link(`/incidents?open=${inc.id}`) || 'KubeEZ → Incidents'].filter(x => x !== '').join('\n'), engine }
            }
            case 'changes': {
                const clusters = await clustersOf(sc)
                const c = findCluster(clusters, intent.text)
                if (!c) return { reply: `Which cluster? ${clusters.map(x => x.clusterName).join(', ')}` }
                await ctx.send?.(L.looking)
                const r = await collectChanges(c, { hours: intent.hours })
                if (!r.items.length) return { reply: `${c.clusterName}: no changes in the last ${intent.hours} h.` }
                const sum = await summarizeChanges(u, c, r)
                return { reply: `${c.clusterName} (${intent.hours} h):\n${sum.summary}`, engine: sum.engine ? { provider: sum.engine.provider, model: sum.engine.model } : null }
            }
            default: {
                await ctx.send?.(L.looking)
                const clusters = await clustersOf(sc)
                // the clusters this is about: the one named, else all of them (up to 5) — read live.
                // A general question ("what is a DaemonSet?") goes straight to the AI, like Claude / ChatGPT.
                const named = clusters.filter(c => new RegExp(`(^|[^a-z0-9-])${String(c.clusterName).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9-])`).test(intent.text.toLowerCase()))
                const general = !named.length && !(state.lastTarget && REFERS.test(intent.text.toLowerCase())) && isGeneralQuestion(intent.text, clusters)
                const about = general ? [] : (named.length ? named : clusters).slice(0, 5)
                if (about.length) ctx.stage?.('Reading your clusters…')
                const snaps = await Promise.all(about.map(c => within(snapshotOf(c), 20e3).then(snap => ({ c, snap: limitSnapshot(snap, nsFilter(sc, u, c)) })).catch(e => ({ c, error: e.message }))))
                // a pod or app named in the question ("web-2", "api deployment"), or "the crashing pod": its logs, describe, events
                let found = snaps.map(x => x.snap && { ...x, t: targetOf(intent.text, x.snap) }).find(x => x?.t)
                if (!found && state.lastTarget && REFERS.test(intent.text.toLowerCase())) {
                    const x = snaps.find(y => y.snap && y.c.id === state.lastTarget.clusterId)
                    const t = x && targetOf(` ${state.lastTarget.kind === 'pod' ? '' : state.lastTarget.kind} ${state.lastTarget.name} `, x.snap)
                    if (t) found = { ...x, t }
                }
                if (found) state.lastTarget = { clusterId: found.c.id, kind: found.t.kind, name: found.t.name }
                if (found && ['pod', 'deployment', 'statefulset', 'daemonset'].includes(found.t.kind) && DIAG.test(intent.text.toLowerCase())) {
                    return await lookInto({ ctx, u, sc, cluster: found.c, t: found.t, state })
                }
                // the live facts the AI answers from
                const blocks = []
                const list = openIncidents(sc).slice(0, 10)
                state.list = list.map(i => i.id); state.at = Date.now()   // so "why 2" / "fix 2" work after this answer
                const mon = incidentDetector.getMonitoring()
                blocks.push({ label: 'clusters (live)', text: clusters.map(c => {
                    const inc = incidentDetector.getIncidents().filter(i => i.clusterId === c.id && !CLOSED.has(i.status) && !i.causedBy && mayView(sc, i))
                    const m = mon.find(x => x.clusterId === c.id)
                    const r = riskScore({ cluster: c, incidents: inc, monitoring: m ? { watched: true, connected: m.connected } : { watched: false }, snapshot: cachedSnapshot(c.id), offsite: undefined, compliance: null })
                    return `${c.clusterName}: Kubernetes ${c.k8sVersion}, ${(c.masterNodes || []).length} control-plane, ${(c.workerNodes || []).length} workers; health score ${r.score}/100 (higher is safer — ${r.level} risk)${r.factors[0] ? `, biggest risk: ${r.factors[0].label}` : ''}; ${inc.length} open problem(s)`
                }).join('\n') || 'No clusters yet.' })
                blocks.push({ label: 'open problems (numbered)', text: list.map((i, n) => `${n + 1}. ${i.severity} — ${reasonLabel(i.reason)} on ${i.clusterName} ${i.namespace ? `${i.namespace}/` : ''}${i.target}: ${i.message}`).join('\n') || 'none' })
                for (const x of snaps) blocks.push(x.snap ? { label: `cluster ${x.c.clusterName} — read live just now`, text: snapshotText(x.snap, x.c.clusterName) } : { label: `cluster ${x.c.clusterName}`, text: `Could not be read just now: ${x.error}` })
                // "how many …" / "which …": KubeEZ counts exactly, the AI tells it
                const q = queryOf(intent.text, snaps.flatMap(x => x.snap?.namespaces || []))
                if (q) for (const x of snaps.filter(y => y.snap)) { const a = answerQuery(q, x.snap, x.c.clusterName); if (a) blocks.push({ label: `KubeEZ counted (exact, from ${x.c.clusterName})`, text: a }) }
                // a question about one thing ("web service ka port", "api ka image kya hai"): its live describe too
                if (found && mayLook(sc, u, found.c)) {
                    const cmd = describeCmd(found.t.kind, found.t.ns, found.t.name)
                    if (cmd) { const d = await within(onCluster(found.c, (ssh) => ssh.execCommand(cmd)), 25e3).then(r => String(r.stdout || r.stderr || ''), () => ''); if (d) blocks.push({ label: `kubectl describe ${found.t.kind} ${found.t.ns}/${found.t.name} (live)`, text: d.slice(0, 6000) }) }
                }
                ctx.stage?.('Asking the AI…')
                const web = source === 'Web'
                const r = await ask(u, { task: 'chat', purpose: `chat (${source})`, maxTokens: web ? 8000 : 1500, system: CHAT_SYSTEM, data: blocks, question: intent.text, history: state.history, ...(ctx.onToken ? { onToken: ctx.onToken } : {}) })
                // Telegram / Slack messages have a size limit; the web chat shows the whole answer
                return { reply: web ? r.text.trim() : r.text.trim().slice(0, 3800), engine: { provider: r.provider, model: r.model } }
            }
        }
    } catch (e) {
        if (e.none) return { reply: L.noEngine, needsAi: true }
        if (e instanceof AiUnavailable || e.code === 'AI_UNAVAILABLE') return { reply: L.aiDown(aiWhy(e)) }
        return { reply: `⚠ ${e.message}` }
    }
}
// the engines' own reasons, shortly ("No answer within 60 s", "Invalid API key")
const aiWhy = (e) => [...new Set((e.attempts || []).map(a => a.error || a.skipped).filter(Boolean))].slice(0, 2).join('; ').slice(0, 200)

// ── looking into a pod: logs, describe, events → problem, cause, fix ──
// may this asker read logs and describe in that cluster? (team chats: the workspace, like its alerts)
const mayLook = (sc, u, c) => !sc.user || kubeLevelOn(u, c) !== 'none'
const W = { problem: 'Problem', cause: 'Cause', proof: 'Proof', fix: 'How to fix it', log: 'Last log lines', changed: 'Changed just before', run: 'A fix KubeEZ can run', removed: (n) => `⚠ ${n} dangerous step(s) removed by KubeEZ.`, noPods: 'it has no pods right now', worst: 'its pod with the most trouble', others: 'Other pods with trouble', notAllowed: 'Your role may not read logs in this cluster.', webApply: 'Preview it (dry-run) and apply it below.', chatApply: 'Preview and apply it in KubeEZ → Ask AI.' }
const looked = new Map()   // pod + 2-minute slot → the AI answer (asking twice costs one model call)

async function lookInto({ ctx, u, sc, cluster, t, state }) {
    if (!mayLook(sc, u, cluster)) return { reply: W.notAllowed }
    const pod = t.pod, wl = t.workload
    if (!pod) return { reply: `${cluster.clusterName}: ${t.kind} ${t.ns}/${t.name} — ${wl.ready}/${wl.want} ready, ${W.noPods}${wl.want === 0 ? ' (scaled to 0)' : ''}.` }
    await ctx.send?.(L.looking)
    ctx.stage?.('Reading the logs, describe and events…')
    const ok = (pod.phase === 'Running' && pod.ready === pod.containers) || pod.phase === 'Succeeded'
    const intro = [
        `🔎 ${cluster.clusterName}: ${pod.ns}/${pod.name} — ${pod.reason || pod.phase} (${pod.ready}/${pod.containers} ready, ${pod.restarts} restarts${pod.node ? `, node ${pod.node}` : ''})`,
        t.kind !== 'pod' ? `(${t.kind} ${t.name}: ${wl.ready}/${wl.want} ready — ${W.worst})` : '',
        t.guessed && t.others?.length ? `${W.others}: ${t.others.map(p => `${p.ns}/${p.name}`).join(', ')}` : ''
    ].filter(Boolean)
    const inc = podIncident(cluster, pod)
    const fresh = await within(onCluster(cluster, (ssh) => podEvidence(ssh, inc)), 35e3).catch(e => ({ data: [], workload: null, error: e.message }))
    if (fresh.error && !fresh.data.length) return { reply: [...intro, '', `⚠ ${fresh.error}`].join('\n') }
    // KubeEZ's own reading of the logs/events goes to the AI as a hint; the answer is the AI's
    const quick = quickDiagnosis(fresh.data, pod)
    const tail = logTail(fresh.data, 8)
    let ai = null, aiErr = null, aiNone = false
    {
        const key = `${inc.id}:${inc.lastSeen}`
        ctx.stage?.('Asking the AI…')
        try {
            if (!looked.has(key)) {
                if (quick) inc.details = `KubeEZ's own check of the logs/events: ${quick.summary} ${quick.cause}`.trim()
                if (ok) inc.details = `${inc.details ? `${inc.details} ` : ''}The pod is running and ready right now; the user asked to check it — say whether the logs show any problem.`
                const p = (async () => {
                    const changes = await within(collectChanges(cluster, { from: Date.now() - 3 * 3600e3, to: Date.now() }), 30e3).then(c => c.items, () => [])
                    const runbook = suggestRunbook(cluster.orgId, inc.reason, fresh.workload)
                    const out = await explainIncident(u, { incident: inc, catalog: CATALOG[inc.reason], cluster, fresh, changes, related: null, runbook })
                    return { ...out, runbook }
                })()
                looked.set(key, p); p.catch(() => looked.delete(key))
                if (looked.size > 100) looked.delete(looked.keys().next().value)
            }
            ai = await looked.get(key)
        } catch (e) { aiErr = aiWhy(e) || e.message; aiNone = !!e.none }
    }
    const lines = [...intro, '']
    if (ai) {
        const a = ai.answer
        lines.push(`${W.problem}: ${a.summary}`)
        if (a.cause) lines.push(`${W.cause}: ${a.cause}`)
        if (a.change) lines.push(`${W.changed}: ${a.change}`)
        if (a.evidence.length) lines.push(`${W.proof}:`, ...a.evidence.slice(0, 3).map(e => `  › ${e}`))
        if (a.fix.length) lines.push(`${W.fix}:`, ...a.fix.slice(0, 6).map((x, i) => `${i + 1}. ${x}`))
        if (a.blockedSteps?.length) lines.push(W.removed(a.blockedSteps.length))
    } else {
        if (aiNone) return { reply: L.noEngine, needsAi: true }
        lines.push(L.aiDown(aiErr))
    }
    if (tail.length) lines.push('', `${W.log}:`, '```', ...tail.map(l => l.slice(0, 220)), '```')
    // a fix KubeEZ can run: the AI's, else what fixed this before on this workload
    const spec = ai?.answer.action || (ai?.runbook && ai.allowedActions?.find(x => x.type === ai.runbook.action.type)) || null
    if (spec) lines.push('', `🛠 ${W.run}: ${spec.type} ${spec.kind}/${spec.name}${spec.type === 'scale' ? ` → ${spec.replicas}` : ''}`, sc.user ? W.webApply : W.chatApply)
    return {
        reply: lines.filter(x => x !== null && x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3800),
        ...(ai?.engine ? { engine: { provider: ai.engine.provider, model: ai.engine.model } } : {}),
        ...(spec && sc.user ? { fix: { clusterId: cluster.id, spec, canAct: canOn(u, 'incident:act', cluster) && canOn(u, 'ai:apply') } } : {})
    }
}

function helpText() {
    return 'I am KubeEZ AI — I answer through the AI connected to this workspace, from live data of your clusters. Ask me:\n• "status" — clusters and risk\n• "incidents" — open problems, numbered\n• "how many namespaces", "show nodes" — what runs in a cluster\n• "check the logs of web-2" — the problem in a pod, its cause and the fix\n• "why 2" — the cause of problem 2\n• "fix 2" — the suggested fix with its dry-run (applied in KubeEZ)\n• "what changed prod 6h" — the change timeline\n• "deploy list", "deploy web 1.4.2 to staging" — when an admin allowed this chat to deploy\n• anything about Kubernetes'
}

export function _reset() { chats.clear() }
