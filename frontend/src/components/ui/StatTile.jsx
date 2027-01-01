import CountUp from './CountUp'

// One number of a page: icon, value, label. The tone says what it means —
// accent (neutral), good, warn, bad, info, idle (nothing measured yet).
export const StatGrid = ({ children, className = 'grid-cols-2 lg:grid-cols-4' }) => <div className={`grid gap-3 ${className}`}>{children}</div>

export default function StatTile({ icon: Icon, label, value, of, sub, tone = 'accent', onClick, title }) {
    const Tag = onClick ? 'button' : 'div'
    const long = typeof value === 'string' && value.length > 8
    return (
        <Tag type={onClick ? 'button' : undefined} onClick={onClick} title={title} data-tone={tone}
            className={`kz-stat min-w-0 p-4 text-left ${onClick ? 'kz-stat-link' : ''}`}>
            <span className="flex items-center gap-2.5 min-w-0">
                {Icon && <span className="kz-stat-icon"><Icon className="w-4 h-4" /></span>}
                <span className="text-xs font-semibold text-slate-400 leading-tight">{label}</span>
            </span>
            <span className={`kz-stat-value mt-3 block font-display font-semibold tracking-tight tabular-nums ${long ? 'text-lg leading-8 truncate' : 'text-[30px] leading-8'}`}>
                <CountUp value={value} />{of != null && <span className="text-base font-medium text-slate-500">/{of}</span>}
            </span>
            {sub && <span className="mt-1 block text-xs text-slate-500 truncate">{sub}</span>}
        </Tag>
    )
}
