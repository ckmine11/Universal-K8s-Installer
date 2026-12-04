import { useState, useEffect, useRef } from 'react'
import { Palette, Sun, Moon, Check } from 'lucide-react'
import { getTheme, setTheme, getAccent, setAccent, ACCENTS } from '../../utils/theme'

// Top bar: the look of KubeEZ in this browser — Zen (light) or Midnight (dark), and an accent colour.
export default function AppearanceMenu() {
    const [open, setOpen] = useState(false)
    const [theme, setT] = useState(getTheme)
    const [accent, setA] = useState(getAccent)
    const ref = useRef(null)
    useEffect(() => {
        const t = (e) => setT(e.detail), a = (e) => setA(e.detail)
        window.addEventListener('kz-theme', t); window.addEventListener('kz-accent', a)
        return () => { window.removeEventListener('kz-theme', t); window.removeEventListener('kz-accent', a) }
    }, [])
    useEffect(() => {
        if (!open) return
        const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
        const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc)
        return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
    }, [open])
    const mode = theme === 'dark' ? 'dark' : 'zen'

    return (
        <div ref={ref} className="relative">
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="dialog" aria-label="Appearance: theme and accent colour" title="Appearance"
                className="p-2.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/5 transition">
                <Palette className="w-5 h-5" />
            </button>
            {open && (
                <div role="dialog" aria-label="Appearance" className="absolute right-0 top-full mt-2 w-[min(17rem,calc(100vw-2rem))] kz-card p-3 z-50 kz-rise">
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500 mb-2">Theme</p>
                    <div className="grid grid-cols-2 gap-1.5 mb-3">
                        {[['zen', 'Zen', Sun], ['dark', 'Midnight', Moon]].map(([k, l, Icon]) => (
                            <button key={k} onClick={() => setTheme(k)} aria-pressed={mode === k}
                                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-bold ${mode === k ? 'border-blue-400/50 bg-blue-500/15 text-white' : 'border-white/10 text-slate-400 hover:text-white'}`}>
                                <Icon className="w-3.5 h-3.5" /> {l}
                            </button>
                        ))}
                    </div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500 mb-2">Accent colour</p>
                    <div className="grid grid-cols-5 gap-1.5">
                        {ACCENTS.map(a => (
                            <button key={a.key || 'default'} onClick={() => setAccent(a.key)} aria-pressed={accent === a.key} aria-label={`Accent: ${a.label}`} title={a.label}
                                className="flex flex-col items-center gap-1 rounded-lg p-1 hover:bg-white/5">
                                <span className={`w-8 h-8 rounded-full flex items-center justify-center ring-offset-2 ring-offset-[var(--kz-surface)] ${accent === a.key ? 'ring-2 ring-slate-200' : ''}`} style={{ background: a.swatch[mode] }}>
                                    {accent === a.key && <Check className="w-4 h-4 text-[#111]" />}
                                </span>
                                <span className="text-[9px] text-slate-400">{a.label}</span>
                            </button>
                        ))}
                    </div>
                    <p className="mt-3 text-[10px] text-slate-500">Saved in this browser. Status colours (green, amber, red) never change.</p>
                </div>
            )}
        </div>
    )
}
