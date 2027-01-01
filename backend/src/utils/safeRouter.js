import express from 'express'

// An express router whose handlers may be async: a rejected promise goes to the
// error handler (express 4 would leave the request hanging without an answer).
const safe = (fn) => typeof fn !== 'function' || fn.length > 3 || fn.handle ? fn : (req, res, next) => {
    try {
        const r = fn(req, res, next)
        if (r?.catch) r.catch(next)
        return r
    } catch (e) { next(e) }
}
export function safeRouter() {
    const router = express.Router()
    for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
        const add = router[m].bind(router)
        router[m] = (path, ...fns) => add(path, ...fns.map(safe))
    }
    return router
}
