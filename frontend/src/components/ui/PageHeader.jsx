// The header of every page: a banner with the page's icon, a small label, the
// title, one line of text and the page's actions on the right. The honeycomb
// (the KubeEZ hexagon) takes the accent colour of the theme — theme-polish.css.

// the decoration of a banner; its parent needs `kz-banner`
export const BannerArt = () => <span aria-hidden="true" className="kz-banner-art" />

export default function PageHeader({ icon: Icon, eyebrow, title, description, actions, children }) {
    return (
        <header className="kz-banner mb-6 flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
            <BannerArt />
            <div className="relative flex items-start gap-4 min-w-0">
                {Icon && <span className="kz-tile hidden sm:flex w-12 h-12"><Icon className="w-[22px] h-[22px]" /></span>}
                <div className="min-w-0">
                    {eyebrow && <div className="mb-1.5 kz-eyebrow">{eyebrow}</div>}
                    <h1 className="font-display text-2xl sm:text-[30px] font-semibold tracking-[-0.03em] text-white leading-tight">{title}</h1>
                    {description && <p className="mt-1.5 max-w-2xl text-sm text-slate-400 leading-relaxed">{description}</p>}
                    {children}
                </div>
            </div>
            {actions && <div className="relative flex flex-wrap items-center gap-2 lg:shrink-0 lg:max-w-[55%] lg:justify-end">{actions}</div>}
        </header>
    )
}
