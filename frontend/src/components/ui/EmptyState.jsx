// Nothing here yet: what belongs here and the next step. `tone="good"` when
// nothing is the good news (no open incidents).
export default function EmptyState({ icon: Icon, title, children, action, tone = 'accent', className = '' }) {
    return (
        <div data-tone={tone} className={`kz-empty px-6 py-10 text-center ${className}`}>
            <span aria-hidden="true" className="kz-empty-hex mx-auto"><Icon className="w-6 h-6" /></span>
            <p className="mt-4 font-display text-base font-semibold text-white">{title}</p>
            {children && <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-400">{children}</p>}
            {action && <div className="mt-5 flex justify-center gap-2">{action}</div>}
        </div>
    )
}
