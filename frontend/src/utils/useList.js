import { useState, useEffect, useCallback, useRef } from 'react'
import { apiFetch } from '../context/AuthContext'

/** The JSON of an answer; an error with the server's own words when it is not ok. */
export const json = async (res) => { const d = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(d.error || `Request failed (${res.status})`), { status: res.status }); return d }

/** A list from the server → { data, error, loading, reload }. url null: not asked for (not in the plan). */
export function useList(url) {
    const [s, set] = useState({ data: null, error: null, loading: !!url })
    const turn = useRef(0)
    const reload = useCallback(async () => {
        if (!url) return
        const t = ++turn.current
        set(x => ({ ...x, loading: true }))
        try { const data = await json(await apiFetch(url)); if (t === turn.current) set({ data, error: null, loading: false }) }
        catch (e) { if (t === turn.current) set(x => ({ ...x, error: e.message, loading: false })) }
    }, [url])
    useEffect(() => { reload(); return () => { turn.current++ } }, [reload])
    return { ...s, reload }
}
