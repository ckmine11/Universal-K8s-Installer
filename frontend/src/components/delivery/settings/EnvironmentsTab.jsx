import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Layers, Snowflake, Plus, Trash2, Lock, Unlock, Pencil, AlertTriangle } from 'lucide-react'
import { featureUsable, featureOn, featureIncluded, featuresKnown } from '../../../config/features'
import ProLock from '../../ui/ProLock'
import { Section, Row, Empty, AddButton, RowButton, Field, FormDialog, ClusterSelect, Pick, ClusterNote, useActions, useClusterFacts, useList } from './bits'

const local = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` }
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const small = 'kz-input !w-auto !py-1.5 !text-[11px]'

function EnvironmentDialog({ env, clusters, send, onClose, onSaved }) {
    const [cid, setCid] = useState(env?.clusterId || '')
    const [facts, read] = useClusterFacts(cid)
    return (
        <FormDialog title={env ? `Edit ${env.name}` : 'New environment'} icon={Layers} label={env ? 'Save' : 'Add environment'}
            initial={{ name: env?.name || '', clusterId: env?.clusterId || '', namespace: env?.namespace || '', ...(env ? {} : { protected: false }) }}
            ready={f => f.name.trim() && f.clusterId && f.namespace.trim()} onClose={onClose}
            submit={async f => { await send(env ? `/api/delivery/environments/${env.id}` : '/api/delivery/environments', env ? 'PUT' : 'POST', { ...f, name: f.name.trim(), namespace: f.namespace.trim() }, env ? 'Environment saved' : 'Environment added', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Name" hint="Lowercase, e.g. prod, staging.">{id => <input id={id} className="kz-input" placeholder="prod" value={f.name} onChange={e => set({ name: e.target.value })} autoFocus autoComplete="off" />}</Field>
                <Field label="Cluster">{id => <ClusterSelect id={id} clusters={clusters} value={f.clusterId} onChange={e => { set({ clusterId: e.target.value }); setCid(e.target.value) }} />}</Field>
                <Field label="Namespace" wide>{id => <Pick id={id} list="env-ns" options={facts[f.clusterId]?.namespaces} placeholder="shop" value={f.namespace} onChange={e => set({ namespace: e.target.value })} />}</Field>
                <ClusterNote f={facts[f.clusterId]} onRetry={() => read(f.clusterId, true)} />
                {!env && <label className="sm:col-span-2 flex items-start gap-2 text-xs text-slate-300 cursor-pointer"><input type="checkbox" className="mt-0.5" checked={f.protected} onChange={e => set({ protected: e.target.checked })} /><span><b className="text-white">Protected</b> — every deploy, roll back and uninstall needs a second person's approval.</span></label>}
            </>}
        </FormDialog>
    )
}

function FreezeDialog({ clusters, send, onClose, onSaved }) {
    const ms = (v) => new Date(v).getTime()
    return (
        <FormDialog title="Plan a change freeze" icon={Snowflake} label="Plan freeze" onClose={onClose}
            initial={{ reason: '', from: local(new Date()), until: local(new Date(Date.now() + 86400e3)), clusterIds: [] }}
            ready={f => f.reason.trim().length >= 3 && ms(f.until) > ms(f.from)}   // an empty date is NaN: not ready
            submit={async f => { await send('/api/delivery/freezes', 'POST', { ...f, from: new Date(f.from).toISOString(), until: new Date(f.until).toISOString() }, 'Freeze planned', { throws: true }); onSaved() }}>
            {(f, set) => <>
                <Field label="Why" wide>{id => <input id={id} className="kz-input" placeholder="e.g. Diwali sale" value={f.reason} maxLength={200} onChange={e => set({ reason: e.target.value })} autoFocus />}</Field>
                <Field label="From">{id => <input id={id} type="datetime-local" className="kz-input" value={f.from} onChange={e => set({ from: e.target.value })} />}</Field>
                <Field label="Until" hint={f.from && f.until && !(ms(f.until) > ms(f.from)) ? 'The end must be after the start.' : 'Up to 31 days, in your time zone.'}>{id => <input id={id} type="datetime-local" className="kz-input" value={f.until} onChange={e => set({ until: e.target.value })} />}</Field>
                <fieldset className="sm:col-span-2"><legend className="kz-label">Clusters</legend>
                    <div className="flex flex-wrap gap-1.5">{[{ id: null, clusterName: 'Every cluster' }, ...clusters].map(c => {
                        const on = c.id ? f.clusterIds.includes(c.id) : !f.clusterIds.length
                        return <button key={c.id || 'all'} type="button" aria-pressed={on} onClick={() => set(x => ({ clusterIds: !c.id ? [] : on ? x.clusterIds.filter(i => i !== c.id) : [...x.clusterIds, c.id] }))} className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${on ? 'border-blue-400/50 bg-blue-500/15 text-white' : 'border-white/10 text-slate-400 hover:text-white'}`}>{c.clusterName || c.id}</button>
                    })}</div></fieldset>
            </>}
        </FormDialog>
    )
}

export default function EnvironmentsTab({ envs, clusters }) {
    const { send, ask, question } = useActions()
    const freezes = useList('/api/delivery/freezes')
    const keys = useList(featureUsable('signGate') ? '/api/delivery/signing-keys' : null)
    const approvals = useList('/api/approvals')
    const [edit, setEdit] = useState(null)      // 'new' | environment
    const [freeze, setFreeze] = useState(false)
    const [saving, setSaving] = useState(null)
    const list = envs.data?.environments || [], canManage = !!envs.data?.canManage
    // only what changed is sent: an older copy of the page never writes over someone else's change
    const change = async (e, patch, done) => { setSaving(e.id); if (await send(`/api/delivery/environments/${e.id}`, 'PUT', patch, done)) await envs.reload(); setSaving(null) }
    const protect = async (e) => {
        if (e.protected && !await ask({ title: `Stop protecting ${e.name}?`, text: 'Deploys, roll backs and uninstalls there run without a second person again.', confirm: 'Stop protecting', danger: true })) return
        change(e, { protected: !e.protected }, e.protected ? `${e.name} is no longer protected` : `${e.name} is protected`)
    }
    const remove = async (e) => {
        const also = [e.protected && 'Its protection ends: deploys there need no second person any more.', e.chatRules > 0 && `${e.chatRules} "deploy from chat" rule${e.chatRules > 1 ? 's' : ''} for it ${e.chatRules > 1 ? 'are' : 'is'} removed too.`].filter(Boolean)
        if (!await ask({ title: `Remove environment ${e.name}?`, text: ['Only the name and its policies go — nothing on the cluster changes.', ...also].join('\n'), confirm: 'Remove', danger: true })) return
        if (await send(`/api/delivery/environments/${e.id}`, 'DELETE', null, 'Environment removed')) envs.reload()
    }
    const endFreeze = async (f) => {
        const active = Date.parse(f.from) <= Date.now()
        if (!await ask({ title: active ? 'End this freeze now?' : 'Cancel this planned freeze?', text: `${f.reason}\nDeploys and GitOps syncs ${active ? 'are possible again right away' : 'will not be stopped'}.`, confirm: active ? 'End freeze' : 'Cancel freeze', danger: true })) return
        if (await send(`/api/delivery/freezes/${f.id}`, 'DELETE', null, active ? 'Freeze ended' : 'Freeze cancelled')) freezes.reload()
    }
    const alone = list.some(e => e.protected) && approvals.data?.approvers?.length < 2
    const planned = (freezes.data?.freezes || []).filter(f => Date.parse(f.until) > Date.now())
    const locked = ['cveGate', 'signGate', 'autoRollback'].some(k => featuresKnown() && featureOn(k) && !featureIncluded(k))

    return (
        <>
            {question}
            {edit && <EnvironmentDialog env={edit === 'new' ? null : edit} clusters={clusters} send={send} onClose={() => setEdit(null)} onSaved={envs.reload} />}
            {freeze && <FreezeDialog clusters={clusters} send={send} onClose={() => setFreeze(false)} onSaved={freezes.reload} />}

            <Section Icon={Layers} title="Environments" what="the environments" list={envs} hint="A name for a namespace on a cluster (dev, staging, prod), with its own rules. A protected one needs a second person (Approvals) for every deploy, roll back and uninstall."
                action={canManage && <AddButton onClick={() => setEdit('new')}><Plus className="w-3.5 h-3.5" /> Add environment</AddButton>}>
                {alone && <p role="status" className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0" /><span>A protected environment needs two people who can approve, and there is only one — deploys there cannot be approved. <Link to="/users" className="underline">Add a second admin</Link>.</span></p>}
                <ul className="space-y-2">{list.map(e => (
                    <Row key={e.id}>
                        <div className="min-w-[10rem] flex-1">
                            <p className="flex items-center gap-2 text-sm font-semibold text-white">{e.name}{e.protected && <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200"><Lock className="w-3 h-3" />protected</span>}</p>
                            <p className="text-slate-400 break-words">{e.clusterName} · <span className="font-mono">{e.namespace}</span></p>
                            {e.signPolicy && keys.data && !keys.data.keys.length && <p className="mt-0.5 flex items-center gap-1 text-amber-200"><AlertTriangle className="w-3 h-3 shrink-0" />No signing key is trusted yet: every image {e.signPolicy.mode === 'block' ? 'is blocked' : 'gets a warning'} (Repositories & keys)</p>}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {featureUsable('cveGate') && (canManage ? (
                                <select className={small} disabled={saving === e.id} value={e.cvePolicy ? `${e.cvePolicy.mode}:${e.cvePolicy.severity}` : 'off'} aria-label={`CVE policy of ${e.name}`} title="Known vulnerabilities in the images of a deploy"
                                    onChange={ev => { const [mode, severity] = ev.target.value.split(':'); change(e, { cvePolicy: mode === 'off' ? { mode } : { mode, severity } }, 'CVE policy saved') }}>
                                    <option value="off">CVE gate: off</option><option value="warn:CRITICAL">CVE: warn on critical</option><option value="block:CRITICAL">CVE: block critical</option><option value="warn:HIGH">CVE: warn on high+</option><option value="block:HIGH">CVE: block high+</option>
                                </select>
                            ) : e.cvePolicy && <span className="kz-chip">CVE: {e.cvePolicy.mode} {e.cvePolicy.severity.toLowerCase()}</span>)}
                            {featureUsable('signGate') && (canManage ? (
                                <select className={small} disabled={saving === e.id} value={e.signPolicy?.mode || 'off'} aria-label={`Image signature policy of ${e.name}`} title="Images must be signed (cosign) with a workspace signing key"
                                    onChange={ev => change(e, { signPolicy: { mode: ev.target.value } }, 'Signature policy saved')}>
                                    <option value="off">Signatures: off</option><option value="warn">Signatures: warn if unsigned</option><option value="block">Signatures: block unsigned</option>
                                </select>
                            ) : e.signPolicy && <span className="kz-chip">signatures: {e.signPolicy.mode}</span>)}
                            {featureUsable('autoRollback') && (canManage ? (
                                <select className={small} disabled={saving === e.id} value={e.autoRollback || 'off'} aria-label={`Auto-rollback of ${e.name}`} title="When a Helm deploy breaks its workload within an hour"
                                    onChange={ev => change(e, { autoRollback: ev.target.value }, 'Auto-rollback saved')}>
                                    <option value="off">Auto-rollback: off</option><option value="ask">Auto-rollback: suggest it</option><option value="auto">Auto-rollback: by itself</option>
                                </select>
                            ) : e.autoRollback && e.autoRollback !== 'off' && <span className="kz-chip">auto-rollback: {e.autoRollback}</span>)}
                            {canManage && <>
                                <RowButton disabled={saving === e.id} onClick={() => protect(e)}>{e.protected ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}{e.protected ? 'Unprotect' : 'Protect'}</RowButton>
                                <RowButton onClick={() => setEdit(e)} aria-label={`Edit ${e.name}`}><Pencil className="w-3 h-3" /></RowButton>
                                <RowButton danger onClick={() => remove(e)} aria-label={`Remove ${e.name}`}><Trash2 className="w-3 h-3" /></RowButton>
                            </>}
                        </div>
                    </Row>
                ))}{!list.length && <Empty>No environments yet. Name your namespaces — e.g. <b className="text-slate-200">staging</b> and <b className="text-slate-200">prod</b> — to protect one, compare the two, and promote an app from one to the next.</Empty>}</ul>
                {locked && <ProLock compact title="CVE gate · Image signatures · Auto-rollback">Per-environment guards: block images with critical vulnerabilities or without a signature, and roll back a deploy that breaks.</ProLock>}
            </Section>

            <Section Icon={Snowflake} title="Change freezes" what="the change freezes" list={freezes} hint="While a freeze runs, nobody deploys, rolls back, uninstalls or syncs GitOps apps on the clusters it covers. An admin can still push an urgent fix by giving a reason — it goes into the audit trail."
                action={freezes.data?.canManage && <AddButton onClick={() => setFreeze(true)}><Plus className="w-3.5 h-3.5" /> Plan a freeze</AddButton>}>
                <ul className="space-y-2">{planned.map(f => {
                    const active = Date.parse(f.from) <= Date.now()
                    return (
                        <Row key={f.id}>
                            <div className="min-w-[10rem] flex-1">
                                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">{f.reason}<span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${active ? 'bg-sky-500/15 text-sky-200' : 'bg-white/[0.06] text-slate-300'}`}>{active ? 'active now' : 'planned'}</span></p>
                                <p className="text-slate-400">{when(f.from)} → {when(f.until)} · {f.clusterIds.length ? f.clusterIds.map(id => clusters.find(c => c.id === id)?.clusterName || id).join(', ') : 'every cluster'}{f.createdBy ? ` · by ${f.createdBy}` : ''}</p>
                            </div>
                            {freezes.data.canManage && <RowButton onClick={() => endFreeze(f)}>{active ? 'End now' : 'Cancel'}</RowButton>}
                        </Row>
                    )
                })}{!planned.length && <Empty>No freeze planned.</Empty>}</ul>
            </Section>
        </>
    )
}
