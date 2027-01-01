import { useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Layers, Package, KeyRound, GitCompare } from 'lucide-react'
import PageHeader from '../components/ui/PageHeader'
import LoadError from '../components/ui/LoadError'
import { useFeatures } from '../config/features'
import { useList } from '../components/delivery/settings/bits'
import EnvironmentsTab from '../components/delivery/settings/EnvironmentsTab'
import SourcesTab from '../components/delivery/settings/SourcesTab'
import AutomationTab from '../components/delivery/settings/AutomationTab'
import PromoteTab from '../components/delivery/settings/PromoteTab'

// Delivery settings of the workspace, in four tabs. Who may change what is
// decided by the server; a Pro section on Free shows an upgrade card.
const TABS = [
    ['environments', 'Environments & freezes', Layers, EnvironmentsTab],
    ['sources', 'Repositories & keys', Package, SourcesTab],
    ['automation', 'CI, previews & chat', KeyRound, AutomationTab],
    ['promote', 'Compare & promote', GitCompare, PromoteTab]
]

export default function DeliverySettings() {
    useFeatures()   // drawn again when the plan and the feature flags arrive
    const [params, setParams] = useSearchParams()
    const tab = TABS.find(([k]) => k === params.get('tab')) || TABS[0]
    const envs = useList('/api/delivery/environments')
    const repos = useList('/api/delivery/repos')
    const list = useList('/api/clusters/list')
    const clusters = useMemo(() => Array.isArray(list.data) ? list.data : list.data?.clusters || [], [list.data])
    const View = tab[3]
    // on a phone the tabs scroll sideways: keep the open one in view
    const tabsRef = useRef(null)
    useEffect(() => { const t = tabsRef.current, e = t?.querySelector('[aria-selected=true]'); if (e) t.scrollLeft = e.offsetLeft - t.offsetLeft - 24 }, [tab])

    return (
        <div className="max-w-5xl mx-auto">
            <PageHeader eyebrow="Workspace" title="Delivery settings" icon={Layers} description="How apps get to your clusters: environments and who must approve, where charts come from, CI tokens and promotions." />
            <div ref={tabsRef} role="tablist" aria-label="Delivery settings" className="mb-6 flex gap-1 w-fit max-w-full overflow-x-auto rounded-2xl border border-white/10 bg-black/25 p-1">
                {TABS.map(([k, label, Icon]) => (
                    <button key={k} type="button" role="tab" aria-selected={tab[0] === k} onClick={() => setParams({ tab: k }, { replace: true })}
                        className={`flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition ${tab[0] === k ? 'bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.08)]' : 'text-slate-400 hover:text-white'}`}><Icon className="w-4 h-4" />{label}</button>
                ))}
            </div>
            {list.error && <LoadError className="mb-5" what="Could not load the clusters" error={list.error} onRetry={list.reload} busy={list.loading} />}
            <div className="space-y-5" role="tabpanel"><View envs={envs} repos={repos} clusters={clusters} /></div>
        </div>
    )
}
