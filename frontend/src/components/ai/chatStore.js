import { useSyncExternalStore } from 'react'
import { apiFetch } from '../../context/AuthContext'
import { aiJob } from './aiJob'

// The Ask AI conversation. It lives outside the page, so an answer that is being
// written still arrives when you look at another page meanwhile. Kept per browser
// tab (sessionStorage) and dropped on sign-out (utils/accountStorage.js).
const STORE = 'kz.ai.chat'
const EMPTY = { msgs: [], busy: false, live: null }
let state = EMPTY, owner = null, running = null
const listeners = new Set()
const set = (patch) => { state = { ...state, ...patch }; for (const l of listeners) l() }
const read = () => { try { const m = JSON.parse(sessionStorage.getItem(STORE)); return Array.isArray(m) ? m : [] } catch { return [] } }
let stored = false
const keep = (msgs) => { try { sessionStorage.setItem(STORE, JSON.stringify(msgs.slice(-40))); stored = true } catch { stored = false /* full or off: only in memory */ } }
// signed out while the AI was answering: the conversation was dropped, the answer must not bring it back
const dropped = () => { try { return stored && sessionStorage.getItem(STORE) === null } catch { return false } }

export const useChat = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state)

/** The page opens for this person. */
export function openChat(userKey) {
    if (state.busy && owner === userKey && !dropped()) return
    running?.abort(); running = null
    owner = userKey
    set({ msgs: read(), busy: false, live: null })
}

export async function sendChat(text) {
    const question = String(text || '').trim()
    if (!question || state.busy) return null
    const run = running = new AbortController()
    // asked again after an error: the error goes, the question is not repeated
    let msgs = state.msgs
    if (msgs.at(-1)?.failed) msgs = msgs.slice(0, -1)
    if (!(msgs.at(-1)?.who === 'me' && msgs.at(-1).text === question)) msgs = [...msgs, { who: 'me', text: question }]
    set({ msgs, busy: true, live: null }); keep(msgs)
    const { ok, data, aborted } = await aiJob('/api/ai/chat', { text: question }, { signal: run.signal, onProgress: (p) => { if (running === run) set({ live: p }) } })
    if (running !== run) return null
    running = null
    if (aborted) { set({ busy: false, live: null }); return null }
    if (dropped()) { set(EMPTY); return null }
    const answer = ok
        ? { who: 'ai', text: data.reply || 'No answer', engine: data.engine || null, needsAi: !!data.needsAi, fix: data.fix || null }
        : { who: 'ai', text: data.error, failed: true }
    msgs = [...state.msgs, answer]
    set({ msgs, busy: false, live: null }); keep(msgs)
    return answer
}

/** Stop waiting for the answer (the question stays, to be asked again). */
export function stopChat() { running?.abort(); running = null; set({ busy: false, live: null }) }

/** "New chat": here and on the server (follow-up questions start fresh). */
export function clearChat() {
    running?.abort(); running = null
    set(EMPTY); keep([])
    apiFetch('/api/ai/chat/reset', { method: 'POST' }).catch(() => { })
}
