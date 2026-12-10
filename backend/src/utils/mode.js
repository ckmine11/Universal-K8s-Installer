// The server's mode, in one spelling: 'saas' (hosted) or 'selfhosted' (the default).
//
// KUBEEZ_MODE was compared as written: the code defaulted to 'self-hosted', the docs said
// 'selfhosted', and a typo such as "SaaS" or "sass" quietly ran a SaaS server as
// self-hosted — without its SaaS protections (no SSH to private addresses, no open setup).
// Imported first by server.js: it reads .env, writes the one spelling back to
// process.env.KUBEEZ_MODE (every other check then compares a known value), and refuses
// to start on a value it does not know.
import dotenv from 'dotenv'

dotenv.config()

const SAAS = new Set(['saas', 'hosted', 'cloud'])
const SELF = new Set(['selfhosted', 'self-hosted', 'self_hosted', 'self hosted', 'onprem', 'on-prem', 'on_prem'])

/** 'saas' | 'selfhosted', or null for a value that is neither */
export function normalizeMode(value) {
    const v = String(value ?? '').trim().toLowerCase()
    if (!v || SELF.has(v)) return 'selfhosted'
    if (SAAS.has(v)) return 'saas'
    return null
}

export function kubeezMode() {
    return normalizeMode(process.env.KUBEEZ_MODE) || 'selfhosted'
}

export function applyModeFromEnv(env = process.env) {
    const mode = normalizeMode(env.KUBEEZ_MODE)
    if (!mode) throw new Error(`KUBEEZ_MODE="${env.KUBEEZ_MODE}" is not a mode — set it to "saas" (hosted) or "selfhosted"`)
    env.KUBEEZ_MODE = mode
    return mode
}

applyModeFromEnv()
