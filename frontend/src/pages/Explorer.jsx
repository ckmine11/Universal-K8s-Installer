import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useList } from '../utils/useList'
import LoadError from '../components/ui/LoadError'
import EmptyState from '../components/ui/EmptyState'
import PageHeader from '../components/ui/PageHeader'
import { Compass, Loader2, Server, ChevronRight, Rocket } from 'lucide-react'

// KubeEZ Explorer from the sidebar: it lives on each cluster (Explorer tab), so
// one cluster with the Explorer opens it straight away; otherwise pick a cluster.
const explorerLink = (id) => `/cluster/${id}?tab=explorer`

export default function Explorer() {
    const navigate = useNavigate()
    const list = useList('/api/clusters/list')
    const clusters = Array.isArray(list.data) ? list.data : list.data ? [] : null
    const only = clusters?.length === 1 && clusters[0].addons?.explorer ? clusters[0].id : null
    useEffect(() => { if (only) navigate(explorerLink(only), { replace: true }) }, [only, navigate])

    if (!clusters && list.error) return <div className="max-w-5xl mx-auto py-10"><LoadError what="Could not load your clusters" error={list.error} onRetry={list.reload} busy={list.loading} /></div>
    if (!clusters || only) return <div role="status" aria-label="Loading" className="flex justify-center py-24"><Loader2 className="w-6 h-6 animate-spin text-slate-500" /></div>

    // clusters with the Explorer first
    const sorted = [...clusters].sort((a, b) => (b.addons?.explorer ? 1 : 0) - (a.addons?.explorer ? 1 : 0))

    return (
        <div className="max-w-7xl mx-auto">
            <PageHeader icon={Compass} eyebrow="Cluster" title="KubeEZ Explorer"
                description="Resources, logs, topology, timeline, Helm and audit for a cluster — choose the cluster to explore." />
            {sorted.length === 0 ? (
                <EmptyState icon={Compass} title="No clusters yet" action={<Link to="/install" className="kz-btn-primary"><Rocket className="w-4 h-4" /> Deploy a cluster</Link>}>Every new cluster gets the Explorer by default.</EmptyState>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {sorted.map(c => {
                        const on = !!c.addons?.explorer
                        return (
                            <Link key={c.id} to={explorerLink(c.id)}
                                className="kz-card kz-card-hover p-5 flex items-center gap-4 group">
                                <div className={`p-3 rounded-2xl border ${on ? 'bg-blue-500/10 border-blue-500/20 text-blue-300' : 'bg-white/5 border-white/10 text-slate-500'}`}>
                                    <Server className="w-5 h-5" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="font-black text-white truncate">{c.clusterName || c.id}</div>
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                        {c.k8sVersion ? `Kubernetes ${c.k8sVersion} · ` : ''}
                                        {on ? <span className="text-emerald-400">Explorer installed</span> : <span>Explorer not installed yet</span>}
                                    </div>
                                </div>
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 group-hover:text-white flex items-center gap-1">
                                    {on ? 'Open' : 'Set up'} <ChevronRight className="w-3.5 h-3.5" />
                                </span>
                            </Link>
                        )
                    })}
                </div>
            )}
        </div>
    )
}
