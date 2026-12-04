import { NavLink, useLocation } from 'react-router-dom'
import { Home, Server, Search, Bell, Menu } from 'lucide-react'
import { sectionLink } from '../../config/clusterSections'

// Phones and small tablets: the five things used most, at the thumb — Clusters, the cluster
// opened last, search (Ctrl + K), incidents with the open count, and the full menu.
export default function MobileNav({ cluster, openIncidents = 0, onSearch, onMenu }) {
    const { pathname } = useLocation()
    const item = 'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-semibold rounded-xl transition'
    const tone = (on) => on ? 'text-white bg-blue-500/15' : 'text-slate-400 active:bg-white/5'
    const inCluster = cluster && pathname.startsWith(`/cluster/${cluster.id}`)
    return (
        <nav aria-label="Quick navigation" className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#08090a]/85 backdrop-blur-xl px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
            <div className="flex items-stretch gap-1 max-w-lg mx-auto">
                <NavLink to="/" end className={({ isActive }) => `${item} ${tone(isActive)}`}><Home className="w-5 h-5" />Clusters</NavLink>
                {cluster
                    ? <NavLink to={sectionLink(cluster.id, 'overview')} className={`${item} ${tone(inCluster)}`} title={cluster.name}><Server className="w-5 h-5" /><span className="max-w-full truncate px-1">{cluster.name}</span></NavLink>
                    : <NavLink to="/connect" className={({ isActive }) => `${item} ${tone(isActive)}`}><Server className="w-5 h-5" />Connect</NavLink>}
                <button onClick={onSearch} className={`${item} ${tone(false)}`} aria-label="Search"><Search className="w-5 h-5" />Search</button>
                <NavLink to="/incidents" className={({ isActive }) => `${item} ${tone(isActive)} relative`} aria-label={`Incidents${openIncidents ? ` (${openIncidents} open)` : ''}`}>
                    <Bell className="w-5 h-5" />Incidents
                    {openIncidents > 0 && <span className="absolute top-0.5 left-1/2 ml-1.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-[9px] font-black text-white flex items-center justify-center">{openIncidents > 9 ? '9+' : openIncidents}</span>}
                </NavLink>
                <button onClick={onMenu} className={`${item} ${tone(false)}`} aria-label="Open the full menu"><Menu className="w-5 h-5" />Menu</button>
            </div>
        </nav>
    )
}
