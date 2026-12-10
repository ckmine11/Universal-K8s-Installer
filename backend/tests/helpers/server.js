// Boots the real backend (src/server.js) in a child process with an isolated,
// throw-away data directory, so tests never touch backend/data.
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export function tempDataDir(prefix = 'kubeez-test-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

// SaaS sign-ups never become Super Admin: like a real operator, create the
// platform admin "root" / "secret123" with the official tool before starting.
export async function startServer(extraEnv = {}) {
    const dataDir = tempDataDir()
    const port = 31000 + Math.floor(Math.random() * 8000)
    const logs = []
    if ((extraEnv.KUBEEZ_MODE || 'saas') === 'saas' && extraEnv.NO_SUPERADMIN !== '1') {
        execFileSync(process.execPath, ['scripts/make-superadmin.js', 'root', 'secret123', 'root@example.com'],
            { cwd: BACKEND, env: { ...process.env, KUBEEZ_DATA_DIR: dataDir }, stdio: 'ignore' })
    }
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: BACKEND,
        env: {
            ...process.env,
            PORT: String(port),
            KUBEEZ_MODE: 'saas',
            APP_SECRET: 'test-secret',
            NODE_ENV: 'test',
            KUBEEZ_TRIAL_DAYS: '0',   // sign-ups are Free; a test turns the Pro trial on itself
            KUBEEZ_DATA_DIR: dataDir,
            ...extraEnv
        },
        stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout.on('data', d => logs.push(d.toString()))
    child.stderr.on('data', d => logs.push(d.toString()))

    const url = `http://127.0.0.1:${port}`
    for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) throw new Error('server exited early:\n' + logs.join(''))
        try {
            const r = await fetch(`${url}/api/health`)
            if (r.ok) break
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 100))
    }

    return {
        url,
        dataDir,
        logs: () => logs.join(''),
        async stop() {
            child.kill()
            await new Promise(r => child.once('exit', r))
            fs.rmSync(dataDir, { recursive: true, force: true })
        }
    }
}

// Small JSON client: api(server)(method, path, token?, body?) → { status, data }
// It works like a script (Bearer header), so it asks the sign-in answers for the
// session token ("returnToken"); the browser gets it only as an httpOnly cookie.
const SIGN_IN = /^\/api\/auth\/(login|setup|register|verify-email|change-password)$/
export function client(server) {
    return async (method, p, token, body) => {
        if (SIGN_IN.test(p) && body && typeof body === 'object' && !('returnToken' in body)) body = { ...body, returnToken: true }
        const r = await fetch(server.url + p, {
            method,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: body && method !== 'GET' ? JSON.stringify(body) : undefined
        })
        let data = null
        try { data = await r.json() } catch { /* non-JSON */ }
        return { status: r.status, data }
    }
}

// In-process tests: give these workspaces an owner on a paid plan (Pro / Enterprise
// features answer 402 otherwise). Call before importing services.
export function paidOrgs(dataDir, orgIds, plan = 'ENTERPRISE') {
    // orgIds: [orgId…] (all on plan) or { orgId: plan }
    const list = Array.isArray(orgIds) ? orgIds.map(o => [o, plan]) : Object.entries(orgIds)
    const users = list.map(([orgId, p], i) => ({ id: `owner-${orgId}`, username: `owner${i}`, email: `owner${i}@example.com`, orgId, role: 'admin', password: 'x', subscription: { plan: p } }))
    fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(users))
}
