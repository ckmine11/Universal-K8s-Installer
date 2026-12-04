// Where Trivy gets its vulnerability (CVE) database — made for on-premises networks.
//
// By default every scan pod downloads the database itself (138 MB) from the internet.
// On-premises that often fails: a proxy is required, a firewall inspects TLS with the
// company's own CA, a firewall breaks Go's newer TLS handshake (post-quantum key share,
// "remote error: tls: internal error"), the pod network cannot reach out, or there is
// no internet at all. So KubeEZ can run its own database server in the cluster
// (kubeez-trivy-db, the Trivy image in server mode): it alone downloads the database —
// through the proxy, trusting the company CA, with the classic TLS handshake, from the
// node's network if needed, or from a file on an internal web server (air-gapped) —
// and the scan pods ask it (Trivy's ClientServer mode) instead of the internet.
//
// testScript() checks all of that from inside the cluster with the same Trivy binary,
// and recommend() turns the results into the settings that work.
import { bad } from './common.js'

export const NS = 'trivy-system'
export const SERVER = 'kubeez-trivy-db'
export const SERVER_URL = `http://${SERVER}.${NS}:4954`
export const DEFAULT_IMAGE = 'mirror.gcr.io/aquasec/trivy:0.75.0'

// registry → { db, java } repositories
export const REGISTRIES = {
    mirror: { host: 'mirror.gcr.io', db: 'aquasec/trivy-db', java: 'aquasec/trivy-java-db' },
    ghcr: { host: 'ghcr.io', db: 'aquasecurity/trivy-db', java: 'aquasecurity/trivy-java-db' }
}
// dbSource: kubeez-* = KubeEZ's database server; the others = every scan pod downloads it
export const DB_SOURCES = [
    ['kubeez-mirror', 'KubeEZ database server, from mirror.gcr.io (recommended)'],
    ['kubeez-ghcr', 'KubeEZ database server, from ghcr.io'],
    ['kubeez-custom', 'KubeEZ database server, from your registry'],
    ['kubeez-relay', 'KubeEZ database server, delivered by KubeEZ (when the cluster cannot reach the registries)'],
    ['kubeez-file', 'KubeEZ database server, from a file on your network (air-gapped)'],
    ['mirror', 'Each scan downloads it from mirror.gcr.io'],
    ['ghcr', 'Each scan downloads it from ghcr.io'],
    ['custom', 'Each scan downloads it from your registry']
]
const KUBEEZ = ['kubeez-mirror', 'kubeez-ghcr', 'kubeez-custom', 'kubeez-relay', 'kubeez-file']
// the server loads a database file (yours, or the copy KubeEZ keeps) instead of downloading from a registry
const fileLike = (s) => ['kubeez-file', 'kubeez-relay'].includes(s?.dbSource)
export const usesServer = (s) => KUBEEZ.includes(s?.dbSource)
const upstreamOf = (src) => String(src || '').replace(/^kubeez-/, '')   // mirror | ghcr | custom | file

/** The form fields (added to the Trivy Operator's). */
export const DB_FIELDS = [
    { key: 'imageSource', type: 'select', label: 'Scan the images', default: 'registry', options: [['registry', 'Downloaded from their registry (Trivy\'s default)'], ['node', 'Already on the nodes — no registry access']], group: 'Database & network', help: 'Trivy downloads each image from its registry to scan it. On a network that blocks that (the same firewall as for the database), scan the copy the node already has: each scan runs on the node of the workload, as root, reading the image from there (Trivy\'s filesystem scan).' },
    { key: 'dbSource', type: 'select', label: 'Vulnerability database from', default: 'kubeez-mirror', options: DB_SOURCES, group: 'Database & network', help: 'With the KubeEZ database server only one pod in the cluster downloads the CVE database (and keeps it up to date); the scans ask it. Use "Test the network" on the Security page to find what works on your network.' },
    { key: 'dbRegistry', type: 'text', label: 'Your registry', default: '', placeholder: 'registry.company.com:5000', group: 'Database & network', showIf: { dbSource: ['custom', 'kubeez-custom'] }, help: 'It must hold aquasec/trivy-db:2 and aquasec/trivy-java-db:1 (copy them with: oras copy ghcr.io/aquasecurity/trivy-db:2 <registry>/aquasec/trivy-db:2).' },
    { key: 'relayVia', type: 'select', label: 'Fetched by', default: 'pod', options: [['pod', 'The database server pod'], ['node', 'The node itself (curl, TLS 1.2)']], group: 'Database & network', showIf: { dbSource: 'kubeez-relay' }, help: 'The node: a cron job on the first control-plane fetches the copy every 6 hours with the node\'s own curl, and the database server runs there and reads it from disk — when TLS from pods is broken off but curl on the node works.' },
    { key: 'dbUrl', type: 'text', label: 'Database file (URL)', default: '', placeholder: 'http://files.company.lan/trivy/db.tar.gz', group: 'Database & network', showIf: { dbSource: 'kubeez-file' }, help: 'db.tar.gz from "oras pull ghcr.io/aquasecurity/trivy-db:2", on a web server or bucket the cluster reaches. Replace the file every day or two, then Repair (or Apply) to load it.' },
    { key: 'httpsProxy', type: 'text', label: 'HTTPS proxy', default: '', placeholder: 'http://proxy.company.lan:3128', group: 'Database & network', showIf: { dbSource: KUBEEZ }, help: 'When the network reaches the internet only through a proxy.' },
    { key: 'noProxy', type: 'text', label: 'No proxy for', default: '', placeholder: '.company.lan,10.0.0.0/8', group: 'Database & network', showIf: { dbSource: KUBEEZ }, help: 'Addresses reached directly (the cluster\'s own addresses are added for you).' },
    { key: 'caBundle', type: 'textarea', label: 'Company CA certificate (PEM)', default: '', placeholder: '-----BEGIN CERTIFICATE-----', group: 'Database & network', showIf: { dbSource: KUBEEZ }, help: 'When a firewall or proxy inspects HTTPS with your company\'s own certificate ("x509: certificate signed by unknown authority").' },
    { key: 'classicTls', type: 'bool', label: 'Classic TLS handshake', default: false, group: 'Database & network', showIf: { dbSource: KUBEEZ }, help: 'Turns off the newer post-quantum key share. Some firewalls break it — "remote error: tls: internal error" while curl on the node works.' },
    { key: 'hostNetwork', type: 'bool', label: 'Download from the node\'s network', default: false, group: 'Database & network', showIf: { dbSource: KUBEEZ }, help: 'When the nodes reach the internet but pods do not (pod network, NAT, MTU). Uses port 4954 on one node.' }
]

const PROXY_RE = /^https?:\/\/([^\s:@/]+(:[^\s@/]*)?@)?[a-z0-9.-]+(:\d{1,5})?\/?$/i
const NO_PROXY_RE = /^[a-z0-9.,:/*_-]*$/i
const REGISTRY_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/i
const PEM_RE = /^(-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*)+$/

/** Clean the database / network settings (throws bad(reason)). ctx.trivyDbUrl = where KubeEZ serves its copy. */
export function validateDb(s = {}, ctx = {}) {
    const dbSource = DB_SOURCES.some(([v]) => v === (s.dbSource || 'kubeez-mirror')) ? (s.dbSource || 'kubeez-mirror') : null
    if (!dbSource) throw bad('Vulnerability database from: pick one of the options')
    const up = upstreamOf(dbSource)
    const out = { imageSource: s.imageSource === 'node' ? 'node' : 'registry', dbSource, dbRegistry: '', dbUrl: '', relayVia: 'pod', httpsProxy: '', noProxy: '', caBundle: '', classicTls: false, hostNetwork: false }
    if (up === 'custom') {
        const r = String(s.dbRegistry || '').trim()
        if (!REGISTRY_RE.test(r)) throw bad('Your registry: a host name or IP, optionally with :port (e.g. registry.company.com:5000)')
        out.dbRegistry = r
    }
    if (dbSource === 'kubeez-file') {
        let u
        try { u = new URL(String(s.dbUrl || '').trim()) } catch { throw bad('Database file: the URL of db.tar.gz, e.g. http://files.company.lan/trivy/db.tar.gz') }
        if (!['http:', 'https:'].includes(u.protocol) || /['"\s`$\\]/.test(u.href)) throw bad('Database file: an http:// or https:// URL')
        out.dbUrl = u.href
    }
    if (dbSource === 'kubeez-relay') {
        if (!ctx.trivyDbUrl) throw bad('Delivered by KubeEZ needs KubeEZ\'s public address (KUBEEZ_PUBLIC_URL on the KubeEZ server), which the cluster must reach.')
        out.dbUrl = ctx.trivyDbUrl
        out.relayVia = s.relayVia === 'node' ? 'node' : 'pod'
    }
    if (usesServer(out)) {
        const p = String(s.httpsProxy || '').trim()
        if (p && !PROXY_RE.test(p)) throw bad('HTTPS proxy: like http://proxy.company.lan:3128 (user:password@ allowed)')
        out.httpsProxy = p
        const np = String(s.noProxy || '').replace(/\s+/g, '')
        if (np.length > 1000 || !NO_PROXY_RE.test(np)) throw bad('No proxy for: comma-separated host names, domains (.company.lan) or networks (10.0.0.0/8)')
        out.noProxy = np
        const ca = String(s.caBundle || '').trim()
        if (ca && (ca.length > 64 * 1024 || !PEM_RE.test(ca + '\n'))) throw bad('Company CA certificate: paste one or more PEM certificates (-----BEGIN CERTIFICATE----- …)')
        out.caBundle = ca ? `${ca}\n` : ''
        out.classicTls = s.classicTls === true || s.classicTls === 'true'
        out.hostNetwork = s.hostNetwork === true || s.hostNetwork === 'true'
    }
    return out
}

/** Chart values for scanning the copies of the images on the nodes (Trivy's filesystem scan). */
export function imageSourceValues(s) {
    if (s.imageSource !== 'node') return {}
    return {
        trivy: { command: 'filesystem' },
        // root reads the files of the image whoever owns them (prod: radar's working directory
        // is not root's — "open trivy.yaml: permission denied"); read-only: DAC_READ_SEARCH, not DAC_OVERRIDE
        trivyOperator: { scanJobPodTemplateContainerSecurityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'], add: ['DAC_READ_SEARCH'] }, privileged: false, readOnlyRootFilesystem: true, runAsUser: 0 } }
    }
}

/** The trivy.* chart values for these settings. */
export function trivyValues(s) {
    const up = upstreamOf(s.dbSource)
    const reg = up === 'custom' ? { host: s.dbRegistry, db: 'aquasec/trivy-db', java: 'aquasec/trivy-java-db' } : REGISTRIES[up] || REGISTRIES.mirror
    const repos = { dbRegistry: reg.host, dbRepository: reg.db, javaDbRegistry: reg.host, javaDbRepository: reg.java }
    if (!usesServer(s)) return s.dbSource === 'mirror' ? {} : repos   // mirror: the chart default
    return {
        ...(fileLike(s) ? {} : repos),
        mode: 'ClientServer', serverURL: SERVER_URL, clientServerSkipUpdate: true,
        // the Java index (for JAR files) is still read by each scan; with a file there is none
        ...(fileLike(s) ? { skipJavaDBUpdate: true } : {})
    }
}

const proxyEnv = (s) => s.httpsProxy ? [
    { name: 'HTTPS_PROXY', value: s.httpsProxy }, { name: 'HTTP_PROXY', value: s.httpsProxy },
    { name: 'NO_PROXY', value: ['localhost', '127.0.0.1', '.svc', '.cluster.local', '10.96.0.0/12', s.noProxy].filter(Boolean).join(',') }
] : []
const tlsEnv = (s) => [
    ...(s.classicTls ? [{ name: 'GODEBUG', value: 'tlsmlkem=0' }] : []),
    // Go reads the default bundle file and every certificate in these folders
    ...(s.caBundle ? [{ name: 'SSL_CERT_DIR', value: '/etc/kubeez-ca:/etc/ssl/certs' }] : [])
]

/** The database server: Deployment + Service (+ the CA as a ConfigMap). */
export function serverManifests(s, image = DEFAULT_IMAGE) {
    const labels = { 'app.kubernetes.io/name': SERVER, 'app.kubernetes.io/managed-by': 'kubeez' }
    const file = fileLike(s)
    const viaNode = s.dbSource === 'kubeez-relay' && s.relayVia === 'node'
    const up = upstreamOf(s.dbSource)
    const reg = up === 'custom' ? { host: s.dbRegistry, db: 'aquasec/trivy-db' } : REGISTRIES[up] || REGISTRIES.mirror
    const caMount = s.caBundle ? [{ name: 'ca', mountPath: '/etc/kubeez-ca', readOnly: true }] : []
    const env = [...proxyEnv(s), ...tlsEnv(s)]
    const out = []
    if (s.caBundle) out.push({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: `${SERVER}-ca`, namespace: NS, labels }, data: { 'ca.crt': s.caBundle } })
    out.push({
        apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: SERVER, namespace: NS, labels },
        spec: {
            replicas: 1, strategy: { type: 'Recreate' }, selector: { matchLabels: { 'app.kubernetes.io/name': SERVER } },
            template: {
                metadata: { labels },
                spec: {
                    ...(s.hostNetwork ? { hostNetwork: true, dnsPolicy: 'ClusterFirstWithHostNet' } : {}),
                    containers: [{
                        name: 'server', image, imagePullPolicy: 'IfNotPresent',
                        ...(file ? { command: ['sh', '-c', LOAD_LOOP] } : { args: ['server', '--listen', '0.0.0.0:4954', '--cache-dir', '/cache', '--db-repository', `${reg.host}/${reg.db}`] }),
                        env: file ? [...env, { name: 'DB_URL', value: viaNode ? `file://${HOST_DIR_MOUNT}/db.tar.gz` : s.dbUrl }] : env, ports: [{ name: 'trivy', containerPort: 4954 }],
                        readinessProbe: { httpGet: { path: '/healthz', port: 4954 }, initialDelaySeconds: 5, periodSeconds: 10, failureThreshold: 3 },
                        resources: { requests: { cpu: '50m', memory: '256Mi' }, limits: { memory: '1Gi' } },
                        volumeMounts: [{ name: 'cache', mountPath: '/cache' }, ...caMount, ...(viaNode ? [{ name: 'node-db', mountPath: HOST_DIR_MOUNT, readOnly: true }] : [])]
                    }],
                    volumes: [{ name: 'cache', emptyDir: { sizeLimit: '3Gi' } }, ...(s.caBundle ? [{ name: 'ca', configMap: { name: `${SERVER}-ca` } }] : []), ...(viaNode ? [{ name: 'node-db', hostPath: { path: HOST_DIR, type: 'DirectoryOrCreate' } }] : [])],
                    // the node that holds the copy (set by the post script: nodeName, so taints do not matter)
                }
            }
        }
    })
    out.push({ apiVersion: 'v1', kind: 'Service', metadata: { name: SERVER, namespace: NS, labels }, spec: { selector: { 'app.kubernetes.io/name': SERVER }, ports: [{ name: 'trivy', port: 4954, targetPort: 4954 }] } })
    return out
}

// busybox wget (TLS 1.2 — it works where Go's TLS 1.3 is broken off) loads db.tar.gz; the server
// runs 12 hours on it with --skip-db-update, then it is loaded again. A failed load keeps the last good database.
export const HOST_DIR = '/var/lib/kubeez/trivy-db'
const HOST_DIR_MOUNT = '/node-db'
const CRON = '/etc/cron.d/kubeez-trivy-db'
export const LOAD_LOOP = [
    'mkdir -p /cache/db',
    'while true; do',
    '  echo "Loading the vulnerability database from $DB_URL"',
    '  rm -rf /tmp/n /tmp/db.tar.gz; mkdir -p /tmp/n',
    '  case "$DB_URL" in file://*) cp "${DB_URL#file://}" /tmp/db.tar.gz ;; *) wget -q -O /tmp/db.tar.gz "$DB_URL" ;; esac',
    '  if [ -s /tmp/db.tar.gz ] && tar -xzf /tmp/db.tar.gz -C /tmp/n && test -s /tmp/n/trivy.db && test -s /tmp/n/metadata.json; then',
    '    cp /tmp/n/* /cache/db/ && echo "Database loaded"',
    '  else echo "Loading failed: could not download $DB_URL, or it is not a Trivy database (db.tar.gz with trivy.db and metadata.json)"; fi',
    '  rm -rf /tmp/n /tmp/db.tar.gz',
    '  if [ -s /cache/db/trivy.db ]; then timeout 43200 trivy server --listen 0.0.0.0:4954 --cache-dir /cache --skip-db-update; else sleep 300; fi',
    'done'
].join('\n')

/** After Helm: the server's image = the chart's Trivy image; the old server goes when it is not used. */
export function postScript(s) {
    const lines = []
    if (s.dbSource === 'kubeez-relay' && s.relayVia === 'node') {
        // the node's own curl (TLS 1.2) fetches KubeEZ's copy now and every 6 hours; the server runs on this node
        const fetch = `curl -fsS --retry 3 --max-time 900 -o ${HOST_DIR}/db.tar.gz.tmp '${s.dbUrl}' && mv -f ${HOST_DIR}/db.tar.gz.tmp ${HOST_DIR}/db.tar.gz`
        lines.push(
            `mkdir -p ${HOST_DIR}`,
            `printf '%s\\n' 'SHELL=/bin/sh' "17 */6 * * * root ${fetch} >/dev/null 2>&1" > ${CRON} && chmod 0644 ${CRON}`,
            `if { ${fetch}; } 2>/tmp/kubeez-trivy-db.err; then log "✓ The node fetched the vulnerability database from KubeEZ ($(du -h ${HOST_DIR}/db.tar.gz | cut -f1)); it does again every 6 hours"; else log "⚠ The node could not fetch the database from KubeEZ: $(tail -c 300 /tmp/kubeez-trivy-db.err)"; fi`,
            `NODE=$(kubectl get nodes -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.status.addresses[?(@.type=="InternalIP")].address}{"\\n"}{end}' | awk -v ips=" $(hostname -I 2>/dev/null) " 'index(ips, " " $2 " ") {print $1; exit}')`,
            `[ -n "$NODE" ] && kubectl -n ${NS} patch deploy ${SERVER} --type merge -p "{\\"spec\\":{\\"template\\":{\\"spec\\":{\\"nodeName\\":\\"$NODE\\"}}}}" >/dev/null`
        )
    } else {
        lines.push(`rm -f ${CRON}`)
    }
    if (usesServer(s)) {
        lines.push(
            `IMG="$(kubectl -n ${NS} get cm trivy-operator-trivy-config -o jsonpath='{.data.trivy\\.repository}' 2>/dev/null):$(kubectl -n ${NS} get cm trivy-operator-trivy-config -o jsonpath='{.data.trivy\\.tag}' 2>/dev/null)"`,
            `case "$IMG" in *:?*) [ "$IMG" != "${DEFAULT_IMAGE}" ] && kubectl -n ${NS} set image deploy/${SERVER} server="$IMG" >/dev/null 2>&1 ;; esac`,
            `${s.caBundle ? '' : `kubectl -n ${NS} delete cm ${SERVER}-ca --ignore-not-found >/dev/null 2>&1; `}kubectl -n ${NS} rollout restart deploy/${SERVER} >/dev/null 2>&1`,
            `if kubectl -n ${NS} rollout status deploy/${SERVER} --timeout=420s >/dev/null 2>&1; then log "✓ KubeEZ database server ready — it ${fileLike(s) ? 'loaded the database file' : 'downloaded the vulnerability database'}"`,
            `else WHY=$(kubectl -n ${NS} logs deploy/${SERVER} --all-containers --tail=200 2>/dev/null | grep -iE 'fatal|error|failed' | tail -1 | cut -c1-400); log "⚠ The KubeEZ database server is not ready yet\${WHY:+: $WHY} — see Security → Test the network"; fi`
        )
    } else {
        lines.push(`kubectl -n ${NS} delete deploy/${SERVER} svc/${SERVER} cm/${SERVER}-ca --ignore-not-found >/dev/null 2>&1 || true`)
    }
    return lines.join('\n')
}

// ── the network test ─────────────────────────────────────────────────────────
// A tag that does not exist: the registry answers "not found" once the connection
// (DNS, TCP, TLS, proxy) works — nothing is downloaded.
const PROBE_TAG = '0-kubeez-probe'
const TEST_POD = 'kubeez-nettest'

/** Targets to try: [{ id, host, repo }] (+ the custom registry, + the file URL) */
export function testTargets(s = {}) {
    const t = Object.entries(REGISTRIES).map(([id, r]) => ({ id, host: r.host, repo: `${r.host}/${r.db}` }))
    if (s.dbRegistry && REGISTRY_RE.test(s.dbRegistry)) t.push({ id: 'custom', host: s.dbRegistry, repo: `${s.dbRegistry}/aquasec/trivy-db` })
    return t
}

/** The shell that runs on the control-plane / via the API: two pods (pod network, node network), their output, cleanup. */
export function testScript(s, image = DEFAULT_IMAGE) {
    const targets = testTargets(s)
    const probe = [
        'for T in ' + targets.map(t => `${t.id}=${t.repo}`).join(' ') + '; do',
        '  ID=${T%%=*}; REPO=${T#*=}',
        '  for M in default classic; do',
        `    if [ "$M" = classic ]; then G=tlsmlkem=0; else G=; fi`,
        `    OUT=$(GODEBUG=$G timeout 45 trivy image --download-db-only --no-progress --quiet --cache-dir /tmp/c-$ID-$M --db-repository "$REPO:${PROBE_TAG}" 2>&1 | tr '\\n\\t' '  ' | tail -c 500)`,
        '    echo "KZNET|$NET|$ID|$M|$OUT"',
        '  done',
        'done',
        ...(s.dbUrl ? [`if wget -q --spider "$DB_URL" 2>/dev/null; then echo "KZNET|$NET|file|default|OK"; else echo "KZNET|$NET|file|default|$(wget -q --spider "$DB_URL" 2>&1 | tail -c 300)"; fi`] : []),
        ...(s.relayUrl ? [`if wget -q --spider "$RELAY_URL" 2>/dev/null; then echo "KZNET|$NET|kubeez|default|OK"; else echo "KZNET|$NET|kubeez|default|$(wget -q --spider "$RELAY_URL" 2>&1 | tail -c 300)"; fi`] : []),
        'echo KZNET-END'
    ].join('\n')
    const pod = (name, host) => ({
        apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: NS, labels: { 'app.kubernetes.io/name': TEST_POD, 'app.kubernetes.io/managed-by': 'kubeez' } },
        spec: {
            restartPolicy: 'Never', activeDeadlineSeconds: 420, ...(host ? { hostNetwork: true, dnsPolicy: 'ClusterFirstWithHostNet' } : {}),
            containers: [{
                name: 'test', image, imagePullPolicy: 'IfNotPresent', command: ['sh', '-c', probe],
                env: [{ name: 'NET', value: host ? 'node' : 'pod' }, ...(s.dbUrl ? [{ name: 'DB_URL', value: s.dbUrl }] : []), ...(s.relayUrl ? [{ name: 'RELAY_URL', value: s.relayUrl }] : []), ...proxyEnv(s), ...(s.caBundle ? [{ name: 'SSL_CERT_DIR', value: '/etc/kubeez-ca:/etc/ssl/certs' }] : [])],
                resources: { requests: { cpu: '20m', memory: '64Mi' }, limits: { memory: '512Mi' } },
                ...(s.caBundle ? { volumeMounts: [{ name: 'ca', mountPath: '/etc/kubeez-ca', readOnly: true }] } : {})
            }],
            ...(s.caBundle ? { volumes: [{ name: 'ca', configMap: { name: `${TEST_POD}-ca` } }] } : {})
        }
    })
    const docs = [
        { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NS } },
        ...(s.caBundle ? [{ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: `${TEST_POD}-ca`, namespace: NS }, data: { 'ca.crt': s.caBundle } }] : []),
        pod(`${TEST_POD}-pod`, false), pod(`${TEST_POD}-node`, true)
    ]
    const K = 'sudo KUBECONFIG=/etc/kubernetes/admin.conf kubectl'
    const b64 = Buffer.from(docs.map(d => JSON.stringify(d)).join('\n---\n')).toString('base64')
    return [
        `IMG="$(${K} -n ${NS} get cm trivy-operator-trivy-config -o jsonpath='{.data.trivy\\.repository}' 2>/dev/null):$(${K} -n ${NS} get cm trivy-operator-trivy-config -o jsonpath='{.data.trivy\\.tag}' 2>/dev/null)"`,
        `case "$IMG" in *:?*) ;; *) IMG='${image}' ;; esac`,
        ...(s.relayUrl ? [`if [ -f /etc/kubernetes/admin.conf ]; then if O=$(curl -sS -o /dev/null -I --max-time 40 '${s.relayUrl}' 2>&1); then echo 'KZNET|host|kubeez|default|OK'; else echo "KZNET|host|kubeez|default|$O" | tr -d '\\n'; echo; fi; fi`] : []),
        `${K} -n ${NS} delete pod ${TEST_POD}-pod ${TEST_POD}-node --ignore-not-found --wait=true >/dev/null 2>&1`,
        `echo '${b64}' | base64 -d | sed "s#${image.replace(/[.]/g, '\\.')}#$IMG#g" | ${K} apply -f - >/dev/null || { echo 'KZNET-FAIL|could not start the test pods'; exit 1; }`,
        'for i in $(seq 1 100); do',
        `  P=$(${K} -n ${NS} get pod ${TEST_POD}-pod ${TEST_POD}-node -o jsonpath='{range .items[*]}{.status.phase}{" "}{end}' 2>/dev/null)`,
        '  case "$P" in *Pending*|*Running*|"") sleep 4 ;; *) break ;; esac',
        'done',
        `for N in pod node; do ${K} -n ${NS} logs ${TEST_POD}-$N 2>/dev/null | grep '^KZNET' || echo "KZNET-STATE|$N|$(${K} -n ${NS} get pod ${TEST_POD}-$N -o jsonpath='{.status.phase} {.status.containerStatuses[0].state.waiting.reason} {.status.containerStatuses[0].state.waiting.message}' 2>/dev/null | cut -c1-300)"; done`,
        `${K} -n ${NS} delete pod ${TEST_POD}-pod ${TEST_POD}-node --ignore-not-found --wait=false >/dev/null 2>&1; ${K} -n ${NS} delete cm ${TEST_POD}-ca --ignore-not-found >/dev/null 2>&1`,
        'true'
    ].join('\n')
}

/** One probe's output → { ok, kind, text } */
export function classify(out) {
    const t = String(out || '')
    if (t === 'OK') return { ok: true, kind: 'ok', text: 'reachable' }
    // the registry answered (the probe tag does not exist / needs a login): the way there works
    if (/MANIFEST_UNKNOWN|NAME_UNKNOWN|NOT_FOUND|manifest unknown|not found|UNAUTHORIZED|unauthorized|DENIED|40[134]/i.test(t) && !/tls:|x509|proxyconnect|timeout|no such host|refused|reset/i.test(t)) return { ok: true, kind: 'ok', text: 'reachable' }
    const kinds = [
        ['tls', /tls: internal error|remote error: tls|alert internal error|SSL alert number|connection reset|handshake failure|unexpected EOF|: EOF/i, 'the TLS handshake is broken off (firewall / TLS inspection)'],
        ['ca', /x509|certificate signed by unknown authority|certificate is not trusted/i, 'the certificate is not trusted (a company CA inspects HTTPS)'],
        ['proxy', /proxyconnect|Proxy Authentication|407/i, 'the proxy refused it'],
        ['dns', /no such host|server misbehaving|bad address/i, 'the name does not resolve (DNS)'],
        ['refused', /connection refused/i, 'the connection is refused'],
        ['timeout', /timeout|deadline exceeded|timed out|i\/o timeout|Terminated/i, 'no answer (blocked or no route)']
    ]
    for (const [kind, re, text] of kinds) if (re.test(t)) return { ok: false, kind, text }
    return { ok: false, kind: 'error', text: t.replace(/\s+/g, ' ').trim().slice(-200) || 'no answer' }
}

/** The test output → { results: [{ net, target, mode, ok, kind, text }], states, error } */
export function parseTest(out) {
    const results = [], states = {}
    let error = null
    for (const line of String(out || '').split('\n')) {
        if (line.startsWith('KZNET-FAIL|')) error = line.slice(11)
        else if (line.startsWith('KZNET-STATE|')) { const [, net, st] = line.split('|'); states[net] = (st || '').trim() }
        else if (line.startsWith('KZNET|')) {
            const [, net, target, mode, ...rest] = line.split('|')
            results.push({ net, target, mode, ...classify(rest.join('|').trim()) })
        }
    }
    return { results, states, error }
}

/**
 * The settings that work, from the results: the KubeEZ server from the first source that
 * answers — plain, with the classic handshake, from the node's network, or both — else
 * what to add (CA, proxy) or the air-gapped way.
 */
export function recommend(results, current = {}) {
    const ok = (net, target, mode) => results.some(r => r.net === net && r.target === target && r.mode === mode && r.ok)
    const base = { ...current }
    for (const target of ['mirror', 'ghcr', 'custom']) {
        if (!results.some(r => r.target === target)) continue
        for (const [net, mode] of [['pod', 'default'], ['pod', 'classic'], ['node', 'default'], ['node', 'classic']]) {
            if (!ok(net, target, mode)) continue
            // only the plain way works for Trivy's own image downloads too; otherwise scan the copies on the nodes
            const settings = { ...base, dbSource: `kubeez-${target}`, classicTls: mode === 'classic', hostNetwork: net === 'node', imageSource: net === 'pod' && mode === 'default' ? (base.imageSource || 'registry') : 'node' }
            const via = [mode === 'classic' && 'the classic TLS handshake', net === 'node' && 'the node\'s network'].filter(Boolean)
            const from = target === 'custom' ? current.dbRegistry : REGISTRIES[target].host
            return { settings, text: `Use the KubeEZ database server, from ${from}${via.length ? `, with ${via.join(' and ')}` : ''}.`, why: via.length ? (mode === 'classic' ? `${from} answers only without the post-quantum key share — a firewall breaks the newer TLS handshake.` : `Pods cannot reach ${from}, the nodes can.`) : null }
        }
    }
    if (!results.some(r => r.target === 'kubeez' && r.net !== 'host' && r.ok) && results.some(r => r.target === 'kubeez' && r.net === 'host' && r.ok)) return { settings: { ...base, dbSource: 'kubeez-relay', relayVia: 'node', imageSource: 'node', classicTls: false, hostNetwork: false }, text: 'Use the KubeEZ database server, delivered by KubeEZ and fetched by the node: the node\'s own curl (TLS 1.2) gets the database from KubeEZ every 6 hours, and the server reads it from the node\'s disk.', why: 'Every TLS 1.3 connection from this network is broken off (pods and nodes alike) — only the node\'s curl with TLS 1.2 gets through.' }
    if (results.some(r => r.target === 'kubeez' && r.ok)) return { settings: { ...base, dbSource: 'kubeez-relay', relayVia: 'pod', imageSource: 'node', classicTls: false, hostNetwork: results.some(r => r.target === 'kubeez' && r.net === 'pod' && r.ok) ? false : true }, text: 'Use the KubeEZ database server, delivered by KubeEZ: KubeEZ downloads the database from its own network and the cluster loads it from KubeEZ.', why: 'The registries cannot be reached from this network over Go\'s TLS (TLS 1.3 is broken off), but KubeEZ can be reached.' }
    if (results.some(r => r.target === 'file' && r.ok)) return { settings: { ...base, dbSource: 'kubeez-file', imageSource: 'node' }, text: 'Load the database from your file (air-gapped).', why: null }
    const kinds = new Set(results.filter(r => !r.ok).map(r => r.kind))
    if (kinds.has('ca')) return { settings: null, text: 'Add your company CA certificate (Trivy Operator settings → Company CA certificate) and test again.', why: 'HTTPS is inspected with a certificate the cluster does not trust.' }
    if (kinds.has('proxy')) return { settings: null, text: 'Check the proxy address and its login, then test again.', why: 'The proxy refused the connection.' }
    if ([...kinds].every(k => ['timeout', 'dns', 'refused'].includes(k))) return { settings: null, text: current.httpsProxy ? 'No way out was found, even through the proxy. Use your own registry or a database file (air-gapped).' : 'No way out to the internet: set the HTTPS proxy if your network has one, or use your own registry / a database file (air-gapped).', why: 'Neither the pods nor the nodes reach the registries.' }
    return { settings: null, text: 'Neither registry works from this network. Use your own registry with a copy of the database, or a database file (air-gapped).', why: null }
}
