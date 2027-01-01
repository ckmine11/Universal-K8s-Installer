import { apiFetch } from '../../context/AuthContext'

// Ask KubeEZ AI something that may take a while (a CPU model, a slow cluster):
// the server answers at once, or gives a job id that is polled until the
// answer is there — so no proxy timeout ever cuts it off. With onProgress the
// answer so far ({ partial }) and what KubeEZ is doing ({ stage }) arrive while
// it runs (polled about once a second). It never throws: no connection is
// { ok: false } like any other error. signal: stop waiting ({ aborted: true }).
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
export async function aiJob(url, body, { maxMs = 8 * 60e3, onProgress = null, signal = null } = {}) {
    const stopped = () => ({ ok: false, aborted: true, data: { error: 'Stopped' } })
    let res, data
    try {
        res = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
        data = await res.json().catch(() => ({}))
    } catch { return signal?.aborted ? stopped() : { ok: false, data: { error: 'KubeEZ could not be reached — check your connection and try again.' } } }
    const jobId = data.jobId
    const end = Date.now() + maxMs
    while (res.status === 202 && jobId && Date.now() < end) {
        if (signal?.aborted) return stopped()
        if (onProgress && (data.partial || data.stage)) onProgress({ partial: data.partial || '', stage: data.stage || '' })
        // while an answer is being written: often, so it reads smoothly (like a chat app)
        await sleep(onProgress ? 350 : 2500)
        if (signal?.aborted) return stopped()
        try {
            const r = await apiFetch(`/api/ai/jobs/${jobId}`)
            // a proxy's "bad gateway" for a moment is a blip too, not the answer
            if ([502, 504].includes(r.status) && !r.headers?.get?.('content-type')?.includes('json')) continue
            res = r
            data = await res.json().catch(() => ({}))
        } catch { /* a network blip — keep polling */ }
    }
    if (signal?.aborted) return stopped()
    if (res.status === 202) return { ok: false, data: { error: 'KubeEZ AI is still working on it — try again in a few minutes.' } }
    if (!res.ok && !data.error) data.error = `KubeEZ AI could not answer (HTTP ${res.status})`
    return { ok: res.ok, status: res.status, data }
}
