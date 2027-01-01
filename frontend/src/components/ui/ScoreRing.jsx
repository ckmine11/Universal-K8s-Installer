// A health score (0–100) as a ring; 100 is safest. Colour = the risk level.
const TONE = { low: ['stroke-emerald-400', 'text-emerald-300'], medium: ['stroke-amber-400', 'text-amber-300'], high: ['stroke-red-400', 'text-red-300'] }

export default function ScoreRing({ score, level, size = 44, title }) {
    const [ring, text] = TONE[level] || TONE.medium
    const C = 2 * Math.PI * 19
    return (
        <span role="img" aria-label={`Health score ${score} of 100`} title={title} className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
            <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" aria-hidden="true">
                <circle cx="22" cy="22" r="19" fill="none" strokeWidth="4" className="stroke-white/10" />
                <circle cx="22" cy="22" r="19" fill="none" strokeWidth="4" strokeLinecap="round" className={`kz-ring ${ring}`} strokeDasharray={`${(Math.max(0, Math.min(100, score)) / 100) * C} ${C}`} />
            </svg>
            <span className={`font-display font-bold tabular-nums ${text}`} style={{ fontSize: size * 0.32 }}>{score}</span>
        </span>
    )
}
