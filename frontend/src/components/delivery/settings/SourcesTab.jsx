import { useState, useEffect } from 'react'
import { Package, Container, ShieldCheck, Coins, Plus, Trash2, Pencil, RefreshCw, Save, Loader2, Check, AlertTriangle, Upload } from 'lucide-react'
import { apiFetch } from '../../../context/AuthContext'
import { featureUsable, featureOn, featureIncluded, featuresKnown } from '../../../config/features'
import ProLock from '../../ui/ProLock'
import NamespacePicker from '../../ui/NamespacePicker'
import { json, Section, Row, Empty, AddButton, RowButton, Field, FormDialog, ClusterSelect, ClusterNote, useActions, useClusterFacts, useList } from './bits'

const locked = (k) => featuresKnown() && featureOn(k) && !featureIncluded(k)
const PASSWORD_KEPT = 'Empty = keep the saved one. If the address changes to another host, enter it again.'

function RepoDialog({ repo, send, onClose, onSaved }) {
    return (
        <FormDialog title={repo ? `Edit ${repo.name}` : 'Add a chart repository'} icon={Package} label={repo ? 'Save' : 'Add repository'} onClose={onClose}
            initial={{ name: repo?.name || '', url: repo?.url || '', username: repo?.username || '', password: '', clearPassword: false }}
            ready={f => f.name.trim() && /^(https|oci):\/\/\S+/.test(f.url.trim())}
            submit={async f => { await send(repo ? `/api/delivery/repos/${repo.id}` : '/api/delivery/repos', repo ? 'PUT' : 'POST', f, repo ? 'Repository saved' : 'Repository added', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Name">{id => <input id={id} className="kz-input" placeholder="ingress-nginx" value={f.name} onChange={e => set({ name: e.target.value })} autoFocus autoComplete="off" />}</Field>
                <Field label="Address" hint="https://… (with a chart list) or oci://…">{id => <input id={id} className="kz-input" placeholder="https://charts.example.com" value={f.url} onChange={e => set({ url: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                <Field label="User name (private repositories)">{id => <input id={id} className="kz-input" value={f.username} onChange={e => set({ username: e.target.value })} autoComplete="off" />}</Field>
                <Field label="Password or token" hint={repo?.hasPassword ? PASSWORD_KEPT : undefined}>{id => <input id={id} type="password" className="kz-input" placeholder={repo?.hasPassword ? 'unchanged' : ''} value={f.password} disabled={f.clearPassword} onChange={e => set({ password: e.target.value })} autoComplete="new-password" />}</Field>
                {repo?.hasPassword && <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={f.clearPassword} onChange={e => set({ clearPassword: e.target.checked, password: '' })} /> Remove the saved password (the repository is public now)</label>}
            </>}
        </FormDialog>
    )
}

function RegistryDialog({ reg, send, onClose, onSaved }) {
    return (
        <FormDialog title={reg ? `Edit ${reg.name}` : 'Add a registry'} icon={Container} label={reg ? 'Save' : 'Add registry'} onClose={onClose}
            initial={{ name: reg?.name || '', server: reg?.server || '', username: reg?.username || '', password: '' }}
            ready={f => f.name.trim() && f.server.trim() && f.username.trim() && (reg || f.password)}
            submit={async f => { await send(reg ? `/api/delivery/registries/${reg.id}` : '/api/delivery/registries', reg ? 'PUT' : 'POST', f, reg ? { title: 'Registry saved', message: f.password ? 'Write the pull secret again so clusters get the new password.' : undefined } : 'Registry added', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Name">{id => <input id={id} className="kz-input" placeholder="ghcr" value={f.name} onChange={e => set({ name: e.target.value })} autoFocus autoComplete="off" />}</Field>
                <Field label="Server">{id => <input id={id} className="kz-input" placeholder="ghcr.io" value={f.server} onChange={e => set({ server: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                <Field label="User name">{id => <input id={id} className="kz-input" value={f.username} onChange={e => set({ username: e.target.value })} autoComplete="off" />}</Field>
                <Field label="Password or access token" hint={reg ? PASSWORD_KEPT : undefined}>{id => <input id={id} type="password" className="kz-input" placeholder={reg ? 'unchanged' : ''} value={f.password} onChange={e => set({ password: e.target.value })} autoComplete="new-password" />}</Field>
            </>}
        </FormDialog>
    )
}

function PullSecretDialog({ reg, clusters, send, onClose }) {
    const [cid, setCid] = useState(clusters.length === 1 ? clusters[0].id : '')
    const [facts, read] = useClusterFacts(cid)
    const names = (s) => [...new Set(s.split(',').map(x => x.trim()).filter(Boolean))]
    return (
        <FormDialog title={`Write the pull secret of ${reg.name}`} subtitle={`kubeez-registry-${reg.name}`} icon={Upload} label="Write pull secret" onClose={onClose}
            initial={{ clusterId: cid, namespaces: '', defaultServiceAccount: false }} ready={f => f.clusterId && names(f.namespaces).length}
            submit={f => send(`/api/clusters/${f.clusterId}/registries/sync`, 'POST', { registryId: reg.id, namespaces: names(f.namespaces), defaultServiceAccount: f.defaultServiceAccount }, d => ({ title: 'Pull secret written', message: d.message }), { throws: true }).then(d => !!d)}>
            {(f, set) => <>
                <Field label="Cluster">{id => <ClusterSelect id={id} clusters={clusters} value={f.clusterId} onChange={e => { set({ clusterId: e.target.value, namespaces: '' }); setCid(e.target.value) }} />}</Field>
                <Field label="Namespaces (comma separated)">{id => <input id={id} className="kz-input" placeholder="shop, dev" value={f.namespaces} onChange={e => set({ namespaces: e.target.value })} autoComplete="off" spellCheck={false} />}</Field>
                <ClusterNote f={facts[f.clusterId]} onRetry={() => read(f.clusterId, true)} />
                {facts[f.clusterId]?.namespaces?.length > 0 && <div className="sm:col-span-2"><NamespacePicker label="Namespaces of the cluster" options={facts[f.clusterId].namespaces} value={names(f.namespaces)} onChange={v => set({ namespaces: v.join(', ') })} /></div>}
                <label className="sm:col-span-2 flex items-start gap-2 text-xs text-slate-300 cursor-pointer"><input type="checkbox" className="mt-0.5" checked={f.defaultServiceAccount} onChange={e => set({ defaultServiceAccount: e.target.checked })} /><span>Use it for the default ServiceAccount — pods there pull without changing manifests</span></label>
            </>}
        </FormDialog>
    )
}

function KeyDialog({ send, onClose, onSaved }) {
    return (
        <FormDialog title="Trust a signing key" icon={ShieldCheck} label="Trust key" onClose={onClose} initial={{ name: '', publicKey: '' }} ready={f => f.name.trim() && f.publicKey.trim()}
            submit={async f => { await send('/api/delivery/signing-keys', 'POST', f, 'Key trusted', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Key name" wide>{id => <input id={id} className="kz-input" placeholder="release" value={f.name} onChange={e => set({ name: e.target.value })} autoFocus autoComplete="off" />}</Field>
                <Field label="Public key (PEM)" wide hint="The content of cosign.pub — never the private key.">{id => <textarea id={id} className="kz-input font-mono !text-[11px] min-h-[110px]" placeholder={'-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----'} value={f.publicKey} onChange={e => set({ publicKey: e.target.value })} spellCheck={false} />}</Field>
            </>}
        </FormDialog>
    )
}

function Prices({ costs, send }) {
    const [r, setR] = useState(null)
    const [busy, setBusy] = useState(false)
    useEffect(() => { if (costs.data?.rates) setR(costs.data.rates) }, [costs.data])
    if (!r) return null
    const can = costs.data.canManage, dirty = JSON.stringify(r) !== JSON.stringify(costs.data.rates)
    const save = async () => { setBusy(true); if (await send('/api/delivery/costs', 'PUT', { currency: r.currency, cpuHour: Number(r.cpuHour), memGiBHour: Number(r.memGiBHour) }, 'Prices saved')) await costs.reload(); setBusy(false) }
    return (
        <div className="flex flex-wrap items-end gap-3">
            {[['currency', 'Currency', 'text', 'w-24'], ['cpuHour', 'Per vCPU-hour', 'number', 'w-32'], ['memGiBHour', 'Per GiB-hour', 'number', 'w-32']].map(([k, label, type, w]) => (
                <div key={k} className={w}><Field label={label}>{id => <input id={id} className="kz-input" type={type} {...(type === 'number' ? { step: 'any', min: 0 } : { maxLength: 5 })} value={r[k]} disabled={!can} onChange={e => setR(x => ({ ...x, [k]: e.target.value }))} />}</Field></div>
            ))}
            {can && <button type="button" onClick={save} disabled={busy || !dirty || r.cpuHour === '' || r.memGiBHour === ''} className="kz-btn-primary !py-2.5 !text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save</button>}
        </div>
    )
}

export default function SourcesTab({ repos, clusters }) {
    const { send, ask, question } = useActions()
    const regs = useList(featureUsable('registries') ? '/api/delivery/registries' : null)
    const keys = useList(featureUsable('signGate') ? '/api/delivery/signing-keys' : null)
    const costs = useList(featureOn('costs') ? '/api/delivery/costs' : null)
    const [open, setOpen] = useState(null)      // { kind, item }
    const [checks, setChecks] = useState({})    // repository id → 'busy' | { ok, text }
    const close = () => setOpen(null)
    const check = async (r) => {
        setChecks(c => ({ ...c, [r.id]: 'busy' }))
        let out
        try { const d = await json(await apiFetch(`/api/delivery/repos/${r.id}/charts?fresh=1`)); out = { ok: true, text: d.oci ? 'OCI registry: checked when you deploy' : `reachable · ${(d.charts || []).length} chart${d.charts?.length === 1 ? '' : 's'}` } } catch (e) { out = { ok: false, text: e.message } }
        setChecks(c => ({ ...c, [r.id]: out }))
    }
    const remove = async (q, url, done, list) => { if (await ask({ confirm: 'Remove', danger: true, ...q }) && await send(url, 'DELETE', null, done)) list.reload() }

    return (
        <>
            {question}
            {open?.kind === 'repo' && <RepoDialog repo={open.item} send={send} onClose={close} onSaved={repos.reload} />}
            {open?.kind === 'reg' && <RegistryDialog reg={open.item} send={send} onClose={close} onSaved={regs.reload} />}
            {open?.kind === 'sync' && <PullSecretDialog reg={open.item} clusters={clusters} send={send} onClose={close} />}
            {open?.kind === 'key' && <KeyDialog send={send} onClose={close} onSaved={keys.reload} />}

            <Section Icon={Package} title="Chart repositories" what="the chart repositories" list={repos} hint="The only places apps may be deployed from: https:// Helm repositories (with a chart list) or oci:// registries. A password is stored encrypted and never shown again."
                action={repos.data?.canManage && <AddButton onClick={() => setOpen({ kind: 'repo' })}><Plus className="w-3.5 h-3.5" /> Add repository</AddButton>}>
                <ul className="space-y-2">{(repos.data?.repos || []).map(r => (
                    <Row key={r.id}>
                        <div className="min-w-[12rem] flex-1">
                            <p className="text-sm font-semibold text-white">{r.name}</p>
                            <p className="font-mono text-slate-400 break-all">{r.url}</p>
                            {r.username && <p className="text-slate-500">as {r.username}{r.hasPassword ? ' (password saved)' : ''}</p>}
                            {checks[r.id] && checks[r.id] !== 'busy' && <p role="status" className={`mt-0.5 flex items-start gap-1 ${checks[r.id].ok ? 'text-emerald-300' : 'text-red-300'}`}>{checks[r.id].ok ? <Check className="w-3 h-3 mt-0.5 shrink-0" /> : <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />}{checks[r.id].text}</p>}
                        </div>
                        <RowButton onClick={() => check(r)} disabled={checks[r.id] === 'busy'}><RefreshCw className={`w-3 h-3 ${checks[r.id] === 'busy' ? 'animate-spin' : ''}`} /> Check</RowButton>
                        {repos.data.canManage && <>
                            <RowButton onClick={() => setOpen({ kind: 'repo', item: r })} aria-label={`Edit ${r.name}`}><Pencil className="w-3 h-3" /></RowButton>
                            <RowButton danger aria-label={`Remove ${r.name}`} onClick={() => remove({ title: `Remove repository ${r.name}?`, text: `Apps already installed keep running.${r.usedBy?.length ? `\nThese stop working: ${r.usedBy.join(', ')}.` : ''}` }, `/api/delivery/repos/${r.id}`, 'Repository removed', repos)}><Trash2 className="w-3 h-3" /></RowButton>
                        </>}
                    </Row>
                ))}{!repos.data?.repos.length && <Empty>None yet — add e.g. <span className="font-mono text-slate-200 break-all">https://kubernetes.github.io/ingress-nginx</span>, or an OCI registry such as <span className="font-mono text-slate-200 break-all">oci://registry-1.docker.io/bitnamicharts</span>.</Empty>}</ul>
            </Section>

            {locked('registries') && <ProLock feature="registries" title="Registries (pull secrets)">A private registry's login written as a pull secret into the namespaces you pick, so pods pull without changing manifests.</ProLock>}
            {featureUsable('registries') && (
                <Section Icon={Container} title="Registries (pull secrets)" what="the registries" list={regs} hint="A private registry's login, written as a pull secret (kubeez-registry-<name>) into the namespaces you pick. The password is stored encrypted."
                    action={regs.data?.canManage && <AddButton onClick={() => setOpen({ kind: 'reg' })}><Plus className="w-3.5 h-3.5" /> Add registry</AddButton>}>
                    <ul className="space-y-2">{(regs.data?.registries || []).map(r => (
                        <Row key={r.id}>
                            <div className="min-w-[12rem] flex-1"><p className="text-sm font-semibold text-white">{r.name}</p><p className="text-slate-400 break-all"><span className="font-mono">{r.server}</span> as {r.username}</p></div>
                            {regs.data.canManage && <>
                                <RowButton onClick={() => setOpen({ kind: 'sync', item: r })} disabled={!clusters.length}><Upload className="w-3 h-3" /> Write to a cluster</RowButton>
                                <RowButton onClick={() => setOpen({ kind: 'reg', item: r })} aria-label={`Edit ${r.name}`}><Pencil className="w-3 h-3" /></RowButton>
                                <RowButton danger aria-label={`Remove ${r.name}`} onClick={() => remove({ title: `Remove registry ${r.name}?`, text: 'Pull secrets already in clusters stay and keep working. Signature checks of private images from it stop working.' }, `/api/delivery/registries/${r.id}`, 'Registry removed', regs)}><Trash2 className="w-3 h-3" /></RowButton>
                            </>}
                        </Row>
                    ))}{!regs.data?.registries.length && <Empty>None yet.</Empty>}</ul>
                </Section>
            )}

            {locked('signGate') && <ProLock feature="signGate" title="Signing keys">Trust cosign public keys and let environments accept only signed images.</ProLock>}
            {featureUsable('signGate') && (
                <Section Icon={ShieldCheck} title="Signing keys" what="the signing keys" list={keys} hint="Public keys of cosign (cosign.pub). An environment with a signature policy accepts only images signed with one of these keys — checked in the registry before each deploy (key-based signing; no keyless). Private registries use the logins above."
                    action={keys.data?.canManage && <AddButton onClick={() => setOpen({ kind: 'key' })}><Plus className="w-3.5 h-3.5" /> Trust a key</AddButton>}>
                    <ul className="space-y-2">{(keys.data?.keys || []).map(k => (
                        <Row key={k.id}>
                            <div className="min-w-[12rem] flex-1"><p className="text-sm font-semibold text-white">{k.name} <span className="text-[11px] font-normal text-slate-400">{k.type.toUpperCase()}</span></p><p className="font-mono text-slate-500 break-all">{k.fingerprint}</p><p className="text-slate-500">added {k.createdAt.slice(0, 10)}{k.createdBy ? ` by ${k.createdBy}` : ''}</p></div>
                            {keys.data.canManage && <RowButton danger aria-label={`Remove ${k.name}`} onClick={() => remove({ title: `Stop trusting ${k.name}?`, text: 'Images signed only with this key fail the signature policy from the next deploy.', confirm: 'Stop trusting' }, `/api/delivery/signing-keys/${k.id}`, 'Key removed', keys)}><Trash2 className="w-3 h-3" /></RowButton>}
                        </Row>
                    ))}{!keys.data?.keys.length && <Empty>No keys yet — with a signature policy, every image fails until one is added.</Empty>}</ul>
                </Section>
            )}

            {featureOn('costs') && (
                <Section Icon={Coins} title="Prices (cost per app)" what="the prices" list={costs} hint="What one vCPU and one GiB of memory cost per hour on your servers or cloud — the Apps tab shows each app's monthly cost from its requests.">
                    <Prices costs={costs} send={send} />
                </Section>
            )}
        </>
    )
}
