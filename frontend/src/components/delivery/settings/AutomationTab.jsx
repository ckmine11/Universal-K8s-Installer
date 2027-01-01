import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { KeyRound, Eye, MessageSquare, Plus, Trash2, AlertTriangle, Loader2 } from 'lucide-react'
import { featureUsable, featureOn, featureIncluded, featuresKnown } from '../../../config/features'
import ProLock from '../../ui/ProLock'
import CopyButton from '../../ui/CopyButton'
import Dialog from '../../ui/Dialog'
import { Section, Row, Empty, AddButton, RowButton, Field, FormDialog, ClusterSelect, RepoSelect, EnvSelect, Pick, ClusterNote, useActions, useClusterFacts, useRepoCharts, useList, releasesIn, parseSet } from './bits'

const locked = (k) => featuresKnown() && featureOn(k) && !featureIncluded(k)
const words = (s) => s.split(',').map(x => x.trim()).filter(Boolean)
const only = (list) => list.length === 1 ? list[0].id : ''

function TokenDialog({ clusters, repos, send, onClose, onCreated }) {
    const [at, setAt] = useState({ clusterId: only(clusters), repoId: only(repos) })
    const [facts, read] = useClusterFacts(at.clusterId)
    const charts = useRepoCharts(at.repoId)
    return (
        <FormDialog title="New deploy token" icon={KeyRound} label="Create token" onClose={onClose}
            initial={{ name: '', ...at, namespace: '', release: '', chart: '', keys: 'image.tag', expiresDays: 90, previews: false }}
            ready={f => f.name.trim().length >= 3 && f.clusterId && f.namespace && f.release && f.repoId && f.chart && words(f.keys).length}
            submit={async f => onCreated(await send('/api/delivery/tokens', 'POST', { ...f, allowedKeys: words(f.keys) }, null, { throws: true }))}>
            {(f, set) => {
                const c = facts[f.clusterId]
                // a release picked brings its namespace and chart along
                const pickRelease = (release) => set(x => { const r = (c?.releases || []).find(y => y.name === release && (!x.namespace || y.namespace === x.namespace)); return { release, ...(r ? { namespace: r.namespace, chart: x.chart || r.chart } : {}) } })
                return <>
                    <Field label="Token name" hint="Where it is used, e.g. github web prod.">{id => <input id={id} className="kz-input" placeholder="ci web prod" value={f.name} maxLength={60} onChange={e => set({ name: e.target.value })} autoFocus autoComplete="off" />}</Field>
                    <Field label="Cluster">{id => <ClusterSelect id={id} clusters={clusters} value={f.clusterId} onChange={e => { set({ clusterId: e.target.value, namespace: '', release: '' }); setAt(a => ({ ...a, clusterId: e.target.value })) }} />}</Field>
                    <Field label="Release">{id => <Pick id={id} list="tok-rel" options={releasesIn(c, f.namespace)} placeholder="web" value={f.release} onChange={e => pickRelease(e.target.value)} />}</Field>
                    <Field label="Namespace">{id => <Pick id={id} list="tok-ns" options={c?.namespaces} placeholder="shop" value={f.namespace} onChange={e => set({ namespace: e.target.value })} />}</Field>
                    <ClusterNote f={c} onRetry={() => read(f.clusterId, true)} />
                    <Field label="Repository">{id => <RepoSelect id={id} repos={repos} value={f.repoId} onChange={e => { set({ repoId: e.target.value }); setAt(a => ({ ...a, repoId: e.target.value })) }} />}</Field>
                    <Field label="Chart">{id => <Pick id={id} list="tok-chart" options={charts} placeholder="web" value={f.chart} onChange={e => set({ chart: e.target.value })} />}</Field>
                    <Field label="Values it may change" hint="Comma separated — everything else stays.">{id => <input id={id} className="kz-input" value={f.keys} onChange={e => set({ keys: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                    <Field label="Expires after">{id => <select id={id} className="kz-input" value={f.expiresDays} onChange={e => set({ expiresDays: Number(e.target.value) })}>{[30, 90, 180, 365].map(d => <option key={d} value={d}>{d} days</option>)}</select>}</Field>
                    {featureOn('previews') && <label className="sm:col-span-2 flex items-start gap-2 text-xs text-slate-300 cursor-pointer"><input type="checkbox" className="mt-0.5" checked={f.previews} onChange={e => set({ previews: e.target.checked })} /><span>Previews too — the pipeline may start and remove a preview environment per pull request</span></label>}
                </>
            }}
        </FormDialog>
    )
}

const curl = (method, path, data) => `curl -fsS -X ${method} ${window.location.origin}${path} \\\n  -H "Authorization: Bearer $KUBEEZ_TOKEN" -H "Content-Type: application/json" \\\n  -d '${data}'`
function NewToken({ made, onClose }) {
    const keys = made.record?.allowedKeys || ['image.tag']
    const set = `{"${keys[0]}": "'"$GIT_SHA"'"}`
    const blocks = [
        ['Deploy from the pipeline', curl('POST', '/api/hooks/deploy', `{"set": ${set}, "commit": {"sha": "'"$GIT_SHA"'", "time": "'"$(git log -1 --format=%cI)"'"}}`), 'The commit is optional — with it, each deploy counts for the DORA lead time.'],
        ...(made.record?.previews ? [['Preview on a pull request', curl('POST', '/api/hooks/preview', `{"pr": '"$PR_NUMBER"', "set": ${set}, "ttlHours": 72}`)], ['Remove it when the pull request closes', curl('DELETE', '/api/hooks/preview', `{"pr": '"$PR_NUMBER"'}`)]] : [])
    ]
    return (
        <Dialog title="Copy the token now" subtitle="It is shown once — KubeEZ keeps only a fingerprint." icon={KeyRound} width="max-w-2xl" keepOpen={() => true} onClose={onClose} footer={<button type="button" onClick={onClose} className="kz-btn-primary !py-2 !text-xs">I have copied it</button>}>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.05] p-3">
                <code className="flex-1 min-w-[12rem] font-mono text-xs text-slate-200 break-all">{made.token}</code><CopyButton text={made.token} label="Copy token" ariaLabel="Copy token" />
            </div>
            <p className="text-xs text-slate-400">Save it in your CI as the secret <span className="font-mono text-slate-200">KUBEEZ_TOKEN</span>, then:</p>
            {blocks.map(([title, text, note]) => (
                <div key={title} className="rounded-xl border border-white/10 bg-black/25 p-3">
                    <div className="flex items-center justify-between gap-2 mb-2"><p className="text-xs font-semibold text-white">{title}</p><CopyButton text={text} ariaLabel={`Copy: ${title}`} /></div>
                    <pre className="overflow-x-auto font-mono text-[11px] text-slate-300">{text}</pre>
                    {note && <p className="mt-1.5 text-[11px] text-slate-500">{note}</p>}
                </div>
            ))}
        </Dialog>
    )
}

function PreviewDialog({ envs, repos, send, onClose, onSaved }) {
    const [envId, setEnvId] = useState(only(envs))
    const env = envs.find(e => e.id === envId)
    const [facts, read] = useClusterFacts(env?.clusterId)
    return (
        <FormDialog title="Start a preview" icon={Eye} label="Start preview" onClose={onClose}
            initial={{ envId, release: '', pr: '', branch: '', set: 'image.tag=', repoId: only(repos), ttlHours: 72 }}
            ready={f => f.envId && f.release && f.repoId && (f.pr || f.branch.trim())}
            submit={async f => {
                const d = await send('/api/delivery/previews', 'POST', { envId: f.envId, release: f.release, ...(f.pr ? { pr: Number(f.pr) } : { branch: f.branch.trim() }), set: parseSet(f.set, { skipEmpty: true }), repoId: f.repoId, ttlHours: f.ttlHours },
                    r => ({ title: 'Preview started', message: `${r.preview.namespace} on ${r.preview.clusterName} — until ${new Date(r.preview.expiresAt).toLocaleString()}` }), { throws: true })
                if (!d) return false
                onSaved()
            }}>
            {(f, set) => <>
                <Field label="Copy the app from environment">{id => <EnvSelect id={id} envs={envs} value={f.envId} onChange={e => { set({ envId: e.target.value, release: '' }); setEnvId(e.target.value) }} />}</Field>
                <Field label="Release">{id => <Pick id={id} list="pv-rel" options={releasesIn(facts[env?.clusterId], env?.namespace)} placeholder="web" value={f.release} onChange={e => set({ release: e.target.value })} />}</Field>
                <ClusterNote f={facts[env?.clusterId]} onRetry={() => read(env?.clusterId, true)} />
                <Field label="Pull request number" hint="Or a branch — one of the two.">{id => <input id={id} className="kz-input" placeholder="42" inputMode="numeric" value={f.pr} onChange={e => set({ pr: e.target.value.replace(/\D/g, ''), branch: '' })} />}</Field>
                <Field label="Branch">{id => <input id={id} className="kz-input" placeholder="feature/login" value={f.branch} onChange={e => set({ branch: e.target.value, pr: '' })} autoComplete="off" spellCheck={false} />}</Field>
                <Field label="Values to change" wide hint="key=value, comma separated — e.g. the image tag of the pull request. The rest is copied.">{id => <input id={id} className="kz-input" placeholder="image.tag=pr-42" value={f.set} onChange={e => set({ set: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                <Field label="Chart repository">{id => <RepoSelect id={id} repos={repos} value={f.repoId} onChange={e => set({ repoId: e.target.value })} />}</Field>
                <Field label="Remove after">{id => <select id={id} className="kz-input" value={f.ttlHours} onChange={e => set({ ttlHours: Number(e.target.value) })}>{[[8, '8 hours'], [24, '1 day'], [72, '3 days'], [168, '7 days'], [336, '14 days']].map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select>}</Field>
            </>}
        </FormDialog>
    )
}

function ChatDialog({ chat, envs, repos, send, onClose, onSaved }) {
    const open = envs.filter(e => !e.protected)
    const [envId, setEnvId] = useState(only(open))
    const env = open.find(e => e.id === envId)
    const [facts, read] = useClusterFacts(env?.clusterId)
    return (
        <FormDialog title="Let a chat deploy an app" icon={MessageSquare} label="Allow" onClose={onClose}
            initial={{ channelId: only(chat.channels), envId, release: '', repoId: only(repos), key: 'image.tag', allowedUsers: '' }}
            ready={f => f.channelId && f.envId && f.release && f.repoId && f.key.trim()}
            submit={async f => { await send('/api/delivery/chat-deploy', 'POST', f, 'The chat may deploy', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Chat channel">{id => <select id={id} className="kz-input" value={f.channelId} onChange={e => set({ channelId: e.target.value })}><option value="">Pick a channel…</option>{chat.channels.map(c => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}</select>}</Field>
                <Field label="Environment" hint="Protected ones are not offered: they need an approval.">{id => <EnvSelect id={id} envs={open} value={f.envId} onChange={e => { set({ envId: e.target.value, release: '' }); setEnvId(e.target.value) }} />}</Field>
                <Field label="Release">{id => <Pick id={id} list="chat-rel" options={releasesIn(facts[env?.clusterId], env?.namespace)} placeholder="web" value={f.release} onChange={e => set({ release: e.target.value })} />}</Field>
                <Field label="Chart repository">{id => <RepoSelect id={id} repos={repos} value={f.repoId} onChange={e => set({ repoId: e.target.value })} />}</Field>
                <ClusterNote f={facts[env?.clusterId]} onRetry={() => read(env?.clusterId, true)} />
                <Field label="Value it sets">{id => <input id={id} className="kz-input" value={f.key} onChange={e => set({ key: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                <Field label="Allowed chat users" hint="Comma separated. Empty = everyone in that chat.">{id => <input id={id} className="kz-input" placeholder="@asha, ravi" value={f.allowedUsers} onChange={e => set({ allowedUsers: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
            </>}
        </FormDialog>
    )
}

export default function AutomationTab({ envs, repos, clusters }) {
    const { send, ask, question } = useActions()
    const tokens = useList(featureUsable('deployTokens') ? '/api/delivery/tokens' : null)
    const previews = useList(featureUsable('previews') ? '/api/delivery/previews' : null)
    const chat = useList(featureUsable('chatDeploy') ? '/api/delivery/chat-deploy' : null)
    const [open, setOpen] = useState(null)
    const [made, setMade] = useState(null)
    const close = () => setOpen(null)
    const envList = envs.data?.environments || [], repoList = repos.data?.repos || []
    const remove = async (q, url, done, list) => { if (await ask({ confirm: 'Remove', danger: true, ...q }) && await send(url, 'DELETE', null, done)) list.reload() }
    // a preview that is being deployed or removed: look again until it settled
    const moving = (previews.data?.previews || []).some(p => p.job?.status === 'running' || (p.expired && !p.error))
    const again = previews.reload
    useEffect(() => { if (!moving) return; const t = setInterval(() => { if (!document.hidden) again() }, 5000); return () => clearInterval(t) }, [moving, again])
    const name = (id) => clusters.find(c => c.id === id)?.clusterName || id
    const noToken = /permission/i.test(tokens.error || '') , noChat = /permission/i.test(chat.error || '')   // admins only: not an error for the others

    return (
        <>
            {question}
            {made && <NewToken made={made} onClose={() => setMade(null)} />}
            {open === 'token' && <TokenDialog clusters={clusters} repos={repoList} send={send} onClose={close} onCreated={d => { setMade(d); tokens.reload(); repos.reload() }} />}
            {open === 'preview' && <PreviewDialog envs={envList} repos={repoList} send={send} onClose={close} onSaved={previews.reload} />}
            {open === 'chat' && <ChatDialog chat={chat.data} envs={envList} repos={repoList} send={send} onClose={close} onSaved={() => { chat.reload(); envs.reload() }} />}

            {locked('deployTokens') && <ProLock feature="deployTokens" title="Deploy tokens (CI)">Deploy one app from GitHub Actions, GitLab CI or Jenkins with a token limited to one release and the values you list.</ProLock>}
            {featureUsable('deployTokens') && !noToken && (
                <Section Icon={KeyRound} title="Deploy tokens (CI)" what="the deploy tokens" list={tokens} hint="A token deploys one app from your pipeline (GitHub Actions, GitLab CI, Jenkins) — one release, one chart, only the values you list. Protected environments, freezes and the CVE gate still apply."
                    action={tokens.data && <AddButton onClick={() => setOpen('token')}><Plus className="w-3.5 h-3.5" /> New token</AddButton>}>
                    <ul className="space-y-2">{(tokens.data?.tokens || []).map(t => {
                        const dead = t.revokedAt || t.expired, soon = !dead && Date.parse(t.expiresAt) - Date.now() < 14 * 864e5
                        return (
                            <Row key={t.id}>
                                <div className={`min-w-[12rem] flex-1 ${dead ? 'opacity-60' : ''}`}>
                                    <p className="text-sm font-semibold text-white">{t.name} <span className="ml-1 font-mono text-[11px] font-normal text-slate-500">{t.hint}</span></p>
                                    <p className="text-slate-400">{name(t.clusterId)} · <span className="font-mono">{t.namespace}/{t.release}</span> · may set {t.allowedKeys.join(', ')}{t.previews ? ' · previews' : ''}</p>
                                    <p className={dead ? 'text-red-300' : soon ? 'text-amber-200' : 'text-slate-500'}>{t.revokedAt ? `revoked${t.revokedBy ? ` by ${t.revokedBy}` : ''}` : t.expired ? 'expired' : `${soon ? 'expires soon: ' : 'until '}${t.expiresAt.slice(0, 10)}`}<span className="text-slate-500">{t.lastUsedAt ? ` · used ${new Date(t.lastUsedAt).toLocaleString()}` : ' · never used'}</span></p>
                                </div>
                                {!t.revokedAt && <RowButton danger aria-label={`Revoke ${t.name}`} onClick={() => remove({ title: `Revoke ${t.name}?`, text: 'Pipelines using it stop deploying right away. This cannot be undone — you would create a new token.', confirm: 'Revoke' }, `/api/delivery/tokens/${t.id}`, 'Token revoked', tokens)}>Revoke</RowButton>}
                            </Row>
                        )
                    })}{!tokens.data?.tokens.length && <Empty>No tokens yet.</Empty>}</ul>
                </Section>
            )}

            {locked('previews') && <ProLock feature="previews" title="Preview environments">A short-lived copy of an app for each pull request or branch, removed by itself when it expires.</ProLock>}
            {featureUsable('previews') && (
                <Section Icon={Eye} title="Preview environments" what="the preview environments" list={previews} hint={`A short-lived copy of an app for one pull request or branch, in its own namespace (web-pr-42): its chart and values plus what you change. It removes itself when it expires — the whole namespace goes. Up to ${previews.data?.max || 30} at a time.`}
                    action={previews.data?.canCreate && <AddButton onClick={() => setOpen('preview')} disabled={!envList.length} title={envList.length ? undefined : 'Add an environment first — a preview copies an app from one'}><Plus className="w-3.5 h-3.5" /> Start a preview</AddButton>}>
                    <ul className="space-y-2">{(previews.data?.previews || []).map(p => (
                        <Row key={p.id}>
                            <div className="min-w-[12rem] flex-1">
                                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white"><span className="font-mono">{p.namespace}</span>
                                    {p.job && <span className={`inline-flex items-center gap-1 text-[11px] ${p.job.status === 'failed' ? 'text-red-300' : p.job.status === 'done' ? 'text-emerald-300' : 'text-blue-300'}`}>{p.job.status === 'running' && <Loader2 className="w-3 h-3 animate-spin" />}{p.job.status === 'running' ? 'deploying…' : p.job.status === 'done' ? 'deployed' : 'deploy failed'}</span>}</p>
                                <p className="text-slate-400 break-words">{p.label} · copy of {p.baseNamespace}/{p.release} on {p.clusterName} · {p.chart} {p.version || ''}{Object.keys(p.set || {}).length ? ` · ${Object.entries(p.set).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}</p>
                                <p className={p.expired ? 'text-amber-200' : 'text-slate-500'}>{p.expired ? 'expired — being removed' : `until ${new Date(p.expiresAt).toLocaleString()}`}</p>
                                {p.job?.status === 'failed' && p.job.error && <p className="text-red-300 break-words">{p.job.error}</p>}
                                {p.error && <p className="text-red-300 break-words">Could not be removed: {p.error}</p>}
                            </div>
                            <RowButton danger aria-label={`Remove ${p.namespace}`} onClick={() => remove({ title: `Remove preview ${p.namespace}?`, text: 'The namespace and everything in it is deleted.' }, `/api/delivery/previews/${p.id}`, 'Preview removed', previews)}><Trash2 className="w-3 h-3" /></RowButton>
                        </Row>
                    ))}{!previews.data?.previews.length && <Empty>No previews running.{!envList.length && ' Add an environment first — a preview copies an app from one.'}</Empty>}</ul>
                </Section>
            )}

            {locked('chatDeploy') && <ProLock feature="chatDeploy" title="Deploy from chat">Deploy from a Slack or Telegram channel, with a confirmation from the same person.</ProLock>}
            {featureUsable('chatDeploy') && !noChat && (
                <Section Icon={MessageSquare} title="Deploy from chat" what="the chat rules" list={chat} hint={'Write "deploy web 1.4.2 to staging" in a Slack or Telegram channel, then "confirm 4821" from the same person within 5 minutes. Only the one value you pick changes. Protected environments and change freezes always refuse; the CVE gate applies.'}
                    action={chat.data?.channels.length > 0 && <AddButton onClick={() => setOpen('chat')}><Plus className="w-3.5 h-3.5" /> Allow a chat</AddButton>}>
                    <ul className="space-y-2">{(chat.data?.rules || []).map(r => (
                        <Row key={r.id}>
                            <div className="min-w-[12rem] flex-1">
                                <p className="text-sm font-semibold text-white">{r.channelName} <span className="text-[11px] font-normal text-slate-500">{r.channelType}</span></p>
                                <p className="text-slate-400">may deploy <span className="font-mono text-slate-200">{r.release}</span> → {r.envName || 'removed environment'} · sets {r.key} · {r.allowedUsers.length ? `only ${r.allowedUsers.join(', ')}` : 'anyone in the chat'}</p>
                                {!chat.data.channels.find(c => c.id === r.channelId)?.chatops && <p className="flex items-center gap-1 text-amber-200"><AlertTriangle className="w-3 h-3 shrink-0" />ChatOps is off for this channel — turn it on in <Link to="/ai/settings" className="underline">AI settings</Link></p>}
                            </div>
                            <RowButton danger aria-label={`Remove chat deploy of ${r.release}`} onClick={() => remove({ title: `Stop ${r.channelName} deploying ${r.release}?`, confirm: 'Stop' }, `/api/delivery/chat-deploy/${r.id}`, 'The chat may no longer deploy it', chat)}><Trash2 className="w-3 h-3" /></RowButton>
                        </Row>
                    ))}{!chat.data?.rules.length && <Empty>{chat.data?.channels.length ? 'No chat may deploy yet.' : <>Add a Slack or Telegram channel under <Link to="/alerts" className="text-blue-300 underline">Alerts</Link> first, then turn ChatOps on for it in <Link to="/ai/settings" className="text-blue-300 underline">AI settings</Link>.</>}</Empty>}</ul>
                </Section>
            )}
            {noToken && noChat && !featureUsable('previews') && <p className="kz-card p-5 text-sm text-slate-400">Only admins manage deploy tokens and chat deploys.</p>}
        </>
    )
}
