import { useState } from 'react'
import { Link } from 'react-router-dom'
import { GitCompare, GitPullRequest, Plus, Trash2, Pencil, Loader2, ArrowRight, ExternalLink, AlertTriangle } from 'lucide-react'
import { apiFetch } from '../../../context/AuthContext'
import { featureUsable, featureOn, featureIncluded, featuresKnown } from '../../../config/features'
import ProLock from '../../ui/ProLock'
import { json, Section, Row, Empty, AddButton, RowButton, Field, FormDialog, RepoSelect, EnvSelect, Pick, ClusterNote, useActions, useClusterFacts, useList, releasesIn, parseSet } from './bits'

const words = (s) => [...new Set(s.split(',').map(x => x.trim()).filter(Boolean))]
const KEY = /^[A-Za-z0-9_-]{1,60}(\.[A-Za-z0-9_-]{1,60}){0,7}$/
const locked = (k) => featuresKnown() && featureOn(k) && !featureIncluded(k)

function Compare({ envs, repos }) {
    const { send, ask, question } = useActions()
    const [cmp, setCmp] = useState({ release: '', a: '', b: '' })
    const [res, setRes] = useState(null)       // { loading } | { error } | { ...answer, from, to } — what was compared, not what the fields say now
    const [keys, setKeys] = useState('image.tag')
    const [repoId, setRepoId] = useState('')
    const [started, setStarted] = useState(null)
    const [busy, setBusy] = useState(false)
    const list = envs.data?.environments || [], repoList = repos.data?.repos || []
    const A = list.find(e => e.id === cmp.a), B = list.find(e => e.id === cmp.b)
    const [facts, read] = useClusterFacts(A?.clusterId, B?.clusterId)
    const change = (p) => { setCmp(c => ({ ...c, ...p })); setRes(null); setStarted(null) }
    const compare = async () => {
        const q = cmp
        setRes({ loading: true }); setStarted(null)
        try { const d = await json(await apiFetch('/api/delivery/compare', { method: 'POST', body: JSON.stringify(q) })); setRes({ ...d, from: q.a, to: q.b }) } catch (e) { setRes({ error: e.message }) }
    }
    const repo = repoId || (repoList.length === 1 ? repoList[0].id : '')
    const taken = words(keys), toggle = (k) => setKeys((taken.includes(k) ? taken.filter(x => x !== k) : [...taken, k]).join(', '))
    const promote = async () => {
        const target = list.find(e => e.id === res.to)
        if (!await ask({
            title: `Promote ${res.release} to ${res.b.env.name}?`, confirm: 'Promote', danger: false,
            text: [`${res.b.env.clusterName} / ${res.b.env.namespace} gets chart ${res.a.release.chart} ${res.a.release.version || ''} and these values from ${res.a.env.name}: ${taken.join(', ')}.`,
                res.b.release ? 'Everything else keeps its own values.' : `${res.release} is not installed there yet: it is installed with only these values.`,
                target?.protected && `${target.name} is protected: a second person has to approve it.`].filter(Boolean).join('\n')
        })) return
        setBusy(true)
        const d = await send('/api/delivery/promote-release', 'POST', { release: res.release, from: res.from, to: res.to, repoId: repo, keys: taken }, r => ({ title: 'Promotion started', message: `${r.promoted.chart} ${r.promoted.version || ''} ${r.promoted.values.join(', ')}` }))
        setBusy(false)
        if (d) setStarted(d)
    }
    const ok = res?.release
    return (
        <Section Icon={GitCompare} title="Compare and promote" what="the environments" list={envs} hint="The same app in two environments: chart version and every value that differs (secrets masked). Then take the version and the values you pick into the next environment.">
            {question}
            {list.length < 2 ? <ul><Empty>This needs two environments, e.g. staging and prod — add them under Environments.</Empty></ul> : (
                <div className="grid sm:grid-cols-3 gap-3 items-start">
                    <Field label="From">{id => <EnvSelect id={id} envs={list.filter(e => e.id !== cmp.b)} value={cmp.a} onChange={e => change({ a: e.target.value })} />}</Field>
                    <Field label="To">{id => <EnvSelect id={id} envs={list.filter(e => e.id !== cmp.a)} value={cmp.b} onChange={e => change({ b: e.target.value })} />}</Field>
                    <Field label="Release">{id => <Pick id={id} list="cmp-rel" options={[...releasesIn(facts[A?.clusterId], A?.namespace), ...releasesIn(facts[B?.clusterId], B?.namespace)]} placeholder="web" value={cmp.release} onChange={e => change({ release: e.target.value.trim() })} onKeyDown={e => { if (e.key === 'Enter' && cmp.release && cmp.a && cmp.b) compare() }} />}</Field>
                    <ClusterNote f={facts[A?.clusterId]} onRetry={() => read(A?.clusterId, true)} />
                    {B && B.clusterId !== A?.clusterId && <ClusterNote f={facts[B.clusterId]} onRetry={() => read(B.clusterId, true)} />}
                    <div className="sm:col-span-3"><button type="button" onClick={compare} disabled={!cmp.release || !cmp.a || !cmp.b || res?.loading} className="kz-btn-primary !py-2 !text-xs">{res?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitCompare className="w-3.5 h-3.5" />} Compare</button></div>
                </div>
            )}
            {res?.error && <p role="alert" className="flex items-start gap-1.5 text-xs text-red-300"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{res.error}</p>}
            {ok && (
                <div className="space-y-3 text-xs">
                    <div className="grid sm:grid-cols-2 gap-2">{['a', 'b'].map(k => (
                        <div key={k} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                            <p className="font-semibold text-white">{res[k].env.name}</p>
                            <p className="text-slate-400 font-mono break-words">{res[k].release ? `${res[k].release.chart} ${res[k].release.version || ''} · revision ${res[k].release.revision} · ${res[k].release.status}` : 'not installed here'}</p>
                        </div>
                    ))}</div>
                    {res.chartDiffers && <p className="text-amber-200">The chart or its version differs.</p>}
                    {res.values && (res.values.length ? (
                        <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
                            <table className="w-full text-[11px]"><thead><tr className="text-left text-slate-500 border-b border-white/10">{featureUsable('promotion') && <th className="p-2 font-semibold">Take over</th>}<th className="p-2 font-semibold">Value</th><th className="p-2 font-semibold">{res.a.env.name}</th><th className="p-2 font-semibold">{res.b.env.name}</th></tr></thead>
                                <tbody>{res.values.map(v => (
                                    <tr key={v.key} className="border-b border-white/[0.05] last:border-0 align-top">
                                        {featureUsable('promotion') && <td className="p-2"><input type="checkbox" aria-label={`Take over ${v.key}`} disabled={v.only === 'b' || !KEY.test(v.key)} checked={taken.includes(v.key)} onChange={() => toggle(v.key)} /></td>}
                                        <td className="p-2 font-mono text-slate-300 break-all">{v.key}</td>
                                        <td className="p-2 font-mono text-slate-200 break-all">{v.only === 'b' ? <span className="text-slate-500">—</span> : JSON.stringify(v.a)}</td>
                                        <td className="p-2 font-mono text-slate-200 break-all">{v.only === 'a' ? <span className="text-slate-500">—</span> : JSON.stringify(v.b)}</td>
                                    </tr>
                                ))}</tbody></table>
                        </div>
                    ) : <p className="text-emerald-300">Same values in both.</p>)}
                    {locked('promotion') && <ProLock compact feature="promotion" title="Promote">Take the version and the values you pick into the next environment in one step.</ProLock>}
                    {featureUsable('promotion') && res.a.release && (
                        <div className="rounded-xl border border-blue-400/20 bg-blue-500/[0.04] p-4 space-y-3">
                            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">Promote {res.release}: {res.a.env.name} <ArrowRight className="w-4 h-4 text-blue-300" /> {res.b.env.name}</p>
                            <div className="grid sm:grid-cols-2 gap-3">
                                <Field label="Values to take over" hint="Tick them above, or type them (comma separated).">{id => <input id={id} className="kz-input" value={keys} onChange={e => setKeys(e.target.value)} autoComplete="off" spellCheck={false} />}</Field>
                                <Field label="Chart repository">{id => <RepoSelect id={id} repos={repoList} value={repo} onChange={e => setRepoId(e.target.value)} />}</Field>
                            </div>
                            <button type="button" onClick={promote} disabled={!repo || !taken.length || busy} className="kz-btn-primary !py-2 !text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />} Promote</button>
                            {started && <p role="status" className="text-emerald-200">Deploy started on {res.b.env.name} — <Link to={`/cluster/${started.clusterId}?tab=apps`} className="underline">follow it in the Apps tab</Link>.</p>}
                        </div>
                    )}
                </div>
            )}
        </Section>
    )
}

function GitDialog({ account, providers, send, onClose, onSaved }) {
    return (
        <FormDialog title={account ? `Edit ${account.name}` : 'Add a Git account'} icon={GitPullRequest} label={account ? 'Save' : 'Add account'} onClose={onClose}
            initial={{ provider: account?.provider || 'github', name: account?.name || '', apiUrl: account?.apiUrl || providers.github?.api || '', username: account?.username || '', token: '' }}
            ready={f => f.name.trim() && f.apiUrl.trim() && (account || f.token)}
            submit={async f => { await send(account ? `/api/delivery/git/${account.id}` : '/api/delivery/git', account ? 'PUT' : 'POST', f, account ? 'Git account saved' : 'Git account added', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Git provider">{id => <select id={id} className="kz-input" value={f.provider} onChange={e => set({ provider: e.target.value, apiUrl: providers[e.target.value]?.api || f.apiUrl, username: '' })}>{Object.entries(providers).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}</select>}</Field>
                <Field label="Account name">{id => <input id={id} className="kz-input" placeholder="acme-github" value={f.name} onChange={e => set({ name: e.target.value })} autoFocus autoComplete="off" />}</Field>
                <Field label="API address" wide hint="Change it only for a self-hosted GitHub Enterprise or GitLab.">{id => <input id={id} className="kz-input" value={f.apiUrl} onChange={e => set({ apiUrl: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                {f.provider === 'bitbucket' && <Field label="Bitbucket user name" wide hint="Only with an app password; empty for an access token.">{id => <input id={id} className="kz-input" value={f.username} onChange={e => set({ username: e.target.value })} autoComplete="off" />}</Field>}
                <Field label="Token" wide hint={`${account ? 'Empty = keep the saved one. ' : ''}${providers[f.provider]?.tokenHint ? `It is ${providers[f.provider].tokenHint}.` : ''}`}>{id => <input id={id} type="password" className="kz-input" placeholder={account ? 'unchanged' : ''} value={f.token} onChange={e => set({ token: e.target.value })} autoComplete="new-password" />}</Field>
            </>}
        </FormDialog>
    )
}

function ByPullRequest() {
    const { send, ask, question } = useActions()
    const git = useList('/api/delivery/git')
    const [open, setOpen] = useState(null)
    const [pr, setPr] = useState({ accountId: '', repo: '', base: 'main', path: '', set: '' })
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null)
    const accounts = git.data?.accounts || [], providers = git.data?.providers || {}
    const accountId = pr.accountId || (accounts.length === 1 ? accounts[0].id : '')
    const P = providers[accounts.find(a => a.id === accountId)?.provider] || { label: 'GitHub', request: 'pull request' }
    const change = (p) => { setPr(x => ({ ...x, ...p })); setResult(null); setError('') }
    const openPr = async (e) => {
        e.preventDefault(); setError(''); setResult(null); setBusy(true)
        try { setResult(await send('/api/delivery/promote', 'POST', { accountId, repo: pr.repo.trim(), base: pr.base.trim() || 'main', path: pr.path.trim(), set: parseSet(pr.set) }, null, { throws: true })) } catch (err) { setError(err.message) }
        setBusy(false)
    }
    const remove = async (a) => { if (await ask({ title: `Remove ${a.name}?`, text: 'Its saved token is deleted here. Open pull requests stay.', confirm: 'Remove', danger: true }) && await send(`/api/delivery/git/${a.id}`, 'DELETE', null, 'Git account removed')) git.reload() }
    return (
        <Section Icon={GitPullRequest} title="Promote by pull request" what="the Git accounts" list={git} hint="Change values in a YAML file of a GitHub, GitLab or Bitbucket repository — KubeEZ opens a pull request (a merge request on GitLab); Argo CD / Flux deploy it once it is merged."
            action={git.data?.canManage && <AddButton onClick={() => setOpen('new')}><Plus className="w-3.5 h-3.5" /> Add Git account</AddButton>}>
            {question}
            {open && <GitDialog account={open === 'new' ? null : open} providers={providers} send={send} onClose={() => setOpen(null)} onSaved={git.reload} />}
            <ul className="space-y-2">{accounts.map(a => (
                <Row key={a.id}>
                    <div className="min-w-[12rem] flex-1"><p className="text-sm font-semibold text-white">{a.name} <span className="ml-1 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">{providers[a.provider]?.label || a.provider}</span></p><p className="font-mono text-slate-400 break-all">{a.apiUrl}{a.username ? ` · ${a.username}` : ''}</p></div>
                    {git.data.canManage && <><RowButton onClick={() => setOpen(a)} aria-label={`Edit ${a.name}`}><Pencil className="w-3 h-3" /></RowButton><RowButton danger onClick={() => remove(a)} aria-label={`Remove ${a.name}`}><Trash2 className="w-3 h-3" /></RowButton></>}
                </Row>
            ))}{!accounts.length && <Empty>No Git account yet.</Empty>}</ul>
            {accounts.length > 0 && (
                <form onSubmit={openPr} aria-label="Open a pull request" className="grid sm:grid-cols-2 gap-3 rounded-xl border border-white/[0.07] p-4">
                    <Field label="Git account">{id => <select id={id} className="kz-input" value={accountId} onChange={e => change({ accountId: e.target.value })}><option value="">Pick an account…</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
                    <Field label="Repository">{id => <input id={id} className="kz-input" placeholder={P.label === 'GitLab' ? 'group/project' : P.label === 'Bitbucket' ? 'workspace/repo' : 'owner/repo'} value={pr.repo} onChange={e => change({ repo: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                    <Field label="Base branch">{id => <input id={id} className="kz-input" value={pr.base} onChange={e => change({ base: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                    <Field label="File">{id => <input id={id} className="kz-input" placeholder="apps/web/prod.yaml" value={pr.path} onChange={e => change({ path: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                    <Field label="Values to set" wide hint="key=value, comma separated. Tags and versions stay text: 1.10 is not read as 1.1.">{id => <input id={id} className="kz-input" placeholder="image.tag=1.4.2, replicas=3" value={pr.set} onChange={e => change({ set: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                    <div className="sm:col-span-2 space-y-2">
                        <button type="submit" disabled={busy || !accountId || !pr.repo.trim() || !pr.path.trim() || !pr.set.trim()} className="kz-btn-primary !py-2 !text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitPullRequest className="w-3.5 h-3.5" />} Open {P.request}</button>
                        {error && <p role="alert" className="flex items-start gap-1.5 text-xs text-red-300"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</p>}
                        {result && <p role="status" className="text-xs text-emerald-200">{result.provider === 'gitlab' ? 'Merge request' : 'Pull request'} <a href={result.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">#{result.number}<ExternalLink className="w-3 h-3" /></a> opened: {result.changes.map(c => `${c.key} ${c.from ?? '—'} → ${c.to}`).join(', ')}</p>}
                    </div>
                </form>
            )}
        </Section>
    )
}

export default function PromoteTab({ envs, repos }) {
    return (
        <>
            <Compare envs={envs} repos={repos} />
            {locked('gitopsPromote') && <ProLock feature="gitopsPromote" title="Promote by pull request">KubeEZ opens a pull request on GitHub, GitLab or Bitbucket that changes a value (e.g. image.tag); Argo CD / Flux deploy it once merged.</ProLock>}
            {featureUsable('gitopsPromote') && <ByPullRequest />}
        </>
    )
}
