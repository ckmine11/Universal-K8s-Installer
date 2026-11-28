import { useEffect, useState } from 'react'
import { apiFetch } from '../context/AuthContext'

// Kubernetes versions for install & upgrade. The server keeps this list current
// (GET /api/k8s/versions, services/k8sReleases.js): every 12 hours it asks
// upstream for new minor versions and the newest patch of each, so a new
// Kubernetes release shows up here without a KubeEZ update. The list below is
// what this KubeEZ shipped with — used until the server answers.
//
// Install scripts take the minor and install its newest patch; an upgrade
// installs the exact version, so upgradeOptions() offers the newest patch.
//
// `status`: 'supported' = actively maintained upstream (gets security patches);
//           'eol'       = End-of-Life (installable, but no more upstream fixes).
// NOTE: keep this NEWEST → OLDEST.

export const K8S_VERSIONS = [
    { value: '1.37.0', label: 'v1.37', badge: 'Latest',  status: 'supported' },
    { value: '1.36.0', label: 'v1.36', badge: '',        status: 'supported' },
    { value: '1.35.0', label: 'v1.35', badge: 'Stable',  status: 'supported' },
    { value: '1.34.0', label: 'v1.34', badge: '',        status: 'eol' },
    { value: '1.33.0', label: 'v1.33', badge: '',        status: 'eol' },
    { value: '1.32.0', label: 'v1.32', badge: '',        status: 'eol' },
    { value: '1.31.0', label: 'v1.31', badge: '',        status: 'eol' },
    { value: '1.30.0', label: 'v1.30', badge: '',        status: 'eol' },
    { value: '1.29.0', label: 'v1.29', badge: '',        status: 'eol' },
    { value: '1.28.0', label: 'v1.28', badge: '',        status: 'eol' },
    { value: '1.27.0', label: 'v1.27', badge: '',        status: 'eol' }
];

let fetched = null
let loading = null

/** The versions the server offers now (the built-in list until it answers). */
export function useK8sVersions() {
    const [list, setList] = useState(fetched || K8S_VERSIONS)
    useEffect(() => {
        if (fetched) return
        loading ||= apiFetch('/api/k8s/versions').then(r => r.ok ? r.json() : null).then(j => { if (j?.versions?.length) fetched = j.versions; return fetched }).catch(() => null).finally(() => { loading = null })
        let live = true
        loading.then(v => { if (live && v) setList(v) })
        return () => { live = false }
    }, [])
    return list
}

const parse = (v) => { const m = /^v?1\.(\d+)\.(\d+)$/.exec(String(v || '').trim()); return m ? { minor: +m[1], patch: +m[2] } : null }

/**
 * Where a cluster on `current` may upgrade to — the next minor (its newest
 * patch) and a newer patch of its own minor: [{ version, kind }], recommended
 * first. kubeadm moves one minor at a time. (Same rule as the server's alerts.)
 */
export function upgradeOptions(current, versions = K8S_VERSIONS) {
    const cur = parse(current)
    if (!cur) return []
    const latest = Math.max(...versions.map(v => parse(v.value)?.minor || 0))
    const patchOf = (m) => versions.find(v => parse(v.value)?.minor === m)?.latest || null
    const out = []
    if (cur.minor < latest) out.push({ version: patchOf(cur.minor + 1) || `1.${cur.minor + 1}.0`, kind: 'minor' })
    const same = parse(patchOf(cur.minor))
    if (same && same.patch > cur.patch) out.push({ version: `1.${cur.minor}.${same.patch}`, kind: 'patch' })
    return out
}

/** "v1.37 (1.37.3) — Latest (Supported)" for a version select */
export const versionLabel = (v) => `${v.label}${v.latest ? ` (${v.latest})` : ''}${v.badge ? ` — ${v.badge}` : ''}${v.isNew ? ' · New' : ''} ${v.status === 'eol' ? '(EOL)' : '(Supported)'}`
