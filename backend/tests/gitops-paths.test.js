// GitOps "new app": the folders of a repository that can be deployed (no guessing the path).
// A fake GitHub (API + raw files) shaped like the repositories met on prod.
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'

const { detectPaths, candidates, readObjects, joinPath, repoHost, _test } = await import('../src/services/gitopsPaths.js')

// microservices-demo-like: a skaffold.yaml at the root, Kustomize with a base and components, Istio files, a chart
const REPO = {
    'skaffold.yaml': 'apiVersion: skaffold/v4beta1\nkind: Config\nmetadata:\n  name: app\n',
    'README.md': '# demo',
    '.github/workflows/ci.yaml': 'on: push\njobs: {}\n',
    'kustomize/kustomization.yaml': 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n- base\n',
    'kustomize/base/kustomization.yaml': 'resources:\n- frontend.yaml\n- cart.yaml\n',
    'kustomize/base/frontend.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: frontend\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: frontend-external\nspec:\n  type: LoadBalancer\n',
    'kustomize/base/cart.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: cart\n',
    'kustomize/components/alloydb/kustomization.yaml': 'apiVersion: kustomize.config.k8s.io/v1alpha1\nkind: Component\n',
    'istio-manifests/gateway.yaml': 'apiVersion: networking.istio.io/v1beta1\nkind: Gateway\nmetadata:\n  name: gw\n',
    'helm-chart/Chart.yaml': 'apiVersion: v2\nname: onlineboutique\nversion: 0.10.0\n',
    'helm-chart/templates/deploy.yaml': '{{ .Values.x }}',
    'deploy/overlays/dev/kustomization.yaml': 'resources:\n- ns.yaml\n- ../../base\n',
    'deploy/overlays/dev/ns.yaml': 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: dev\n',
    'deploy/base/kustomization.yaml': 'resources:\n- app.yaml\n',
    'deploy/base/app.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: app\n  namespace: webapp\n',
    'deploy/otel/docker-compose.yaml': 'services:\n  otel:\n    image: otel\n'
}
const calls = []
const fakeGitHub = async (url) => {
    calls.push(url)
    const ok = (body, type = 'json') => ({ ok: true, status: 200, json: async () => body, text: async () => type === 'json' ? JSON.stringify(body) : body })
    if (url === 'https://api.github.com/repos/acme/shop') return ok({ default_branch: 'main' })
    if (url === 'https://api.github.com/repos/acme/shop/git/trees/main?recursive=1') return ok({ truncated: false, tree: Object.keys(REPO).map(path => ({ path, type: 'blob' })) })
    if (url.startsWith('https://api.github.com/repos/acme/private')) return { ok: false, status: 404 }
    if (url.startsWith('https://api.github.com/repos/acme/busy')) return { ok: false, status: 403 }
    const raw = url.match(/^https:\/\/raw\.githubusercontent\.com\/acme\/shop\/main\/(.+)$/)
    if (raw && REPO[decodeURIComponent(raw[1])] != null) return ok(REPO[decodeURIComponent(raw[1])], 'text')
    return { ok: false, status: 404 }
}
beforeEach(() => { _test.useFetch(fakeGitHub); _test.clear(); calls.length = 0 })
after(() => _test.useFetch(null))
const byPath = (r) => Object.fromEntries(r.paths.map(p => [p.path, p]))

test('the folders of a repository, judged: base deploys, root/components/Namespace/compose would fail', async () => {
    const r = await detectPaths('https://github.com/acme/shop.git')
    assert.equal(r.supported, true); assert.equal(r.repo, 'acme/shop'); assert.equal(r.branch, 'main', 'HEAD = the default branch')
    const p = byPath(r)
    assert.equal(p['kustomize/base'].verdict, 'warn'); assert.deepEqual(p['kustomize/base'].kinds.sort(), ['Deployment', 'Service'])
    assert.match(p['kustomize/base'].notes.join(), /LoadBalancer Service/)
    // a kustomization that only builds on another folder is judged with it
    assert.equal(p.kustomize.verdict, 'warn'); assert.deepEqual(p.kustomize.uses, ['kustomize/base']); assert.equal(p.kustomize.objects, 3)
    assert.equal(p[''].verdict, 'no', 'the repository root: skaffold.yaml'); assert.match(p[''].notes[0], /not Kubernetes objects \(skaffold\.yaml\)/)
    assert.equal(p['kustomize/components/alloydb'].verdict, 'no'); assert.match(p['kustomize/components/alloydb'].notes[0], /Kustomize component/)
    assert.equal(p['istio-manifests'].verdict, 'warn'); assert.match(p['istio-manifests'].notes[0], /needs networking\.istio\.io/)
    assert.equal(p['helm-chart'].verdict, 'ok'); assert.equal(p['helm-chart'].chart, 'onlineboutique')
    assert.equal(p['helm-chart/templates'], undefined, 'a chart\'s templates are not an app')
    assert.equal(p['deploy/overlays/dev'].verdict, 'no'); assert.match(p['deploy/overlays/dev'].notes.join(), /cluster-wide objects \(Namespace\)/)
    assert.equal(p['deploy/base'].verdict, 'warn'); assert.equal(p['deploy/base'].namespace, 'webapp'); assert.match(p['deploy/base'].notes[0], /choose webapp/)
    assert.equal(p['deploy/otel'].verdict, 'no')
    assert.equal(p['.github/workflows'], undefined, 'hidden folders skipped')
    // best first: what deploys before what fails
    const order = r.paths.map(x => x.verdict)
    assert.deepEqual(order, [...order].sort((a, b) => ['ok', 'warn', 'no'].indexOf(a) - ['ok', 'warn', 'no'].indexOf(b)))
    // remembered for a while: no second round of requests
    const n = calls.length
    await detectPaths('https://github.com/acme/shop.git')
    assert.equal(calls.length, n)
})

test('Flux: a chart cannot be a Flux app here; a namespace in the files is fine (targetNamespace)', async () => {
    const p = byPath(await detectPaths('https://github.com/acme/shop', 'HEAD', 'flux'))
    assert.equal(p['helm-chart'].verdict, 'no'); assert.match(p['helm-chart'].notes[0], /choose Argo CD/)
    assert.equal(p['deploy/base'].verdict, 'ok')
})

test('private / missing, rate limited, other hosts, bad input', async () => {
    await assert.rejects(detectPaths('https://github.com/acme/private'), (e) => e.status === 404 && /private/.test(e.message))
    await assert.rejects(detectPaths('https://github.com/acme/busy'), (e) => e.status === 503 && /type the path/.test(e.message))
    assert.equal((await detectPaths('https://bitbucket.org/acme/shop')).supported, false)
    await assert.rejects(detectPaths('http://github.com/acme/shop'), (e) => e.status === 400)
    await assert.rejects(detectPaths('https://u:p@github.com/acme/shop'), (e) => e.status === 400)
    await assert.rejects(detectPaths('https://github.com/acme/shop', 'main;rm -rf'), (e) => e.status === 400)
    assert.equal(calls.some(u => !/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test(u)), false, 'only the Git host is asked')
})

test('helpers: hosts, paths, YAML objects, candidates', () => {
    assert.deepEqual(repoHost('https://gitlab.com/g/sub/r.git'), { kind: 'gitlab', project: 'g/sub/r', label: 'g/sub/r' })
    assert.equal(repoHost('https://github.com/a/b/tree/main'), null)
    assert.equal(joinPath('a/b', '../c'), 'a/c'); assert.equal(joinPath('a', '../../x'), null); assert.equal(joinPath('', './base/'), 'base')
    assert.deepEqual(readObjects('apiVersion: v1\nkind: List\nitems:\n- apiVersion: v1\n  kind: ConfigMap\n  metadata: {name: x, namespace: y}\n'), [{ apiVersion: 'v1', kind: 'ConfigMap', name: 'x', namespace: 'y', serviceType: null }])
    assert.ok(readObjects('a: [').every(o => o.notK8s))
    assert.ok(readObjects('apiVersion: skaffold/v3\nkind: Config\n')[0].notK8s)
    assert.deepEqual(candidates(['a/Chart.yaml', 'a/templates/x.yaml', 'a/charts/sub/Chart.yaml', 'b/x.yml', 'node_modules/p/k.yaml']).map(c => [c.path, c.type]), [['a', 'helm'], ['b', 'yaml']])
})
