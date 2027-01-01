import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Plug, Power } from 'lucide-react'
import { apiFetch, useAuth } from '../../context/AuthContext'
import { can } from '../../config/permissions'

// Can the AI of this workspace answer? 'ready' | 'none' (nothing connected) |
// 'off' (turned off) | null (not known yet) — and which engine is asked first.
export function useAiReady(task = 'chat') {
    const [ai, setAi] = useState({ state: null, engine: null })
    useEffect(() => {
        let on = true
        apiFetch('/api/ai').then(r => r.ok ? r.json() : null).then(d => {
            if (!on || !d?.engines) return
            const usable = d.engines.filter(e => e.enabled !== false)
            setAi({ state: d.enabled === false ? 'off' : usable.length ? 'ready' : 'none', engine: usable.find(e => e.id === d.effectiveRoutes?.[task]?.[0]) || usable[0] || null })
        }).catch(() => { })
        return () => { on = false }
    }, [task])
    return { ...ai, blocked: ai.state === 'none' || ai.state === 'off', setNone: () => setAi({ state: 'none', engine: null }) }
}

/** "Connect an AI first" / "AI is turned off" — with the way to change it, for who may. */
export function AiNotice({ state, children }) {
    const { user } = useAuth()
    if (state !== 'none' && state !== 'off') return null
    const manage = can(user?.role, 'ai:manage')
    const off = state === 'off', Icon = off ? Power : Plug
    return (
        <div className="rounded-2xl border border-amber-400/30 bg-amber-500/[0.07] p-4 flex flex-wrap items-center gap-3">
            <Icon className="w-5 h-5 text-amber-300 shrink-0" />
            <div className="flex-1 min-w-[240px] text-xs text-amber-100 leading-relaxed">
                <div className="text-sm font-semibold text-white">{off ? 'KubeEZ AI is turned off for this workspace' : 'Connect an AI model first'}</div>
                {off ? 'Turn it on in AI settings to use it again.' : <>{children} Connect any model — Claude, Gemini, OpenAI, OpenRouter, Groq… or your own offline one (Ollama, LM Studio, vLLM…).</>}
                {!manage && ' Ask an admin of your workspace to do it.'}
            </div>
            {manage && <Link to="/ai/settings" className="kz-btn-primary !text-xs"><Icon className="w-4 h-4" /> {off ? 'Open AI settings' : 'Connect AI'}</Link>}
        </div>
    )
}
