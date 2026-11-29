import PDFDocument from 'pdfkit'

// A cluster's security findings to take away: CSV files (one per kind, for a
// spreadsheet or tickets) and a PDF report (scanner status, what to fix first,
// every critical / high finding with its fix). Input: summarizeSecurity() output.

// ── CSV ──────────────────────────────────────────────────────────────────────
// a cell starting with = + - @ is shown as text, never run as a spreadsheet formula
const esc = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"` }
const csv = (head, rows) => [head.join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n') + '\r\n'
export const advisoryUrl = (id) => /^CVE-\d{4}-\d+$/i.test(id || '') ? `https://nvd.nist.gov/vuln/detail/${id.toUpperCase()}` : /^GHSA-/i.test(id || '') ? `https://github.com/advisories/${id}` : ''

/** What to do to get an image's fixes — by who ships the image */
export function fixAdvice(i) {
    if (i.fixVia?.kind === 'kubernetes') return 'Part of Kubernetes itself: upgrade the cluster to the newest patch (cluster page → Upgrade) — the control plane gets the new image.'
    if (i.fixVia?.kind === 'addon') return `Comes with the ${i.fixVia.addon} add-on: update it (Add-ons → Manage & logs → Settings → newest version).`
    return 'Use a newer tag of this image that has these versions, or rebuild it on an updated base image, then deploy it.'
}
const fixTitle = (i) => i.fixVia?.kind === 'kubernetes' ? `Upgrade Kubernetes (${i.image})` : i.fixVia?.kind === 'addon' ? `Update the ${i.fixVia.addon} add-on (${i.image})` : `Update ${i.image}`

export const CSV_KINDS = ['vulnerabilities', 'images', 'misconfigurations', 'rbac', 'secrets']

export function securityCsv(s, kind) {
    if (kind === 'vulnerabilities') return csv(
        ['namespace', 'kind', 'workload', 'container', 'image', 'severity', 'cve', 'score', 'package', 'installed', 'fixed_in', 'title', 'scanned_at', 'advisory'],
        s.workloads.flatMap(w => w.vulns.map(v => {
            const c = w.containers.find(x => x.container === v.container)
            return [w.namespace, w.kind, w.name, v.container, c?.image, v.severity, v.id, v.score, v.pkg, v.installed, v.fixed || 'no fix yet', v.title, c?.updatedAt, advisoryUrl(v.id)]
        })))
    if (kind === 'images') return csv(
        ['image', 'critical', 'high', 'medium', 'low', 'fixable_critical', 'fixable_high', 'without_fix', 'workloads', 'package_upgrades', 'how_to_fix', 'scanned_at'],
        s.images.map(i => [i.image, i.counts.critical, i.counts.high, i.counts.medium, i.counts.low, i.fixableCritical, i.fixableHigh, i.unfixed, i.workloads.join(' '), i.fixes.map(f => `${f.pkg} ${f.installed} -> ${f.fixed}`).join('; '), fixAdvice(i), i.updatedAt]))
    if (kind === 'misconfigurations') return csv(
        ['namespace', 'kind', 'name', 'severity', 'check', 'title', 'fix', 'critical', 'high', 'medium', 'low'],
        s.workloads.filter(w => w.misconfig).flatMap(w => (w.misconfig.checks.length ? w.misconfig.checks : [null]).map(k =>
            [w.namespace, w.kind, w.name, k?.severity, k?.id, k?.title, k?.fix, w.misconfig.counts.critical, w.misconfig.counts.high, w.misconfig.counts.medium, w.misconfig.counts.low])))
    if (kind === 'rbac') return csv(
        ['scope', 'kind', 'name', 'built_in', 'severity', 'check', 'title', 'fix'],
        s.rbac.flatMap(r => (r.checks.length ? r.checks : [null]).map(k => [r.namespace || 'cluster-wide', r.kind, r.nameFromReport ? `${r.name} (a system: role; name not in the report)` : r.name, r.builtin ? 'yes' : 'no', k?.severity, k?.id, k?.title, k?.fix])))
    if (kind === 'secrets') return csv(
        ['namespace', 'kind', 'workload', 'container', 'image', 'critical', 'high', 'medium', 'low'],
        s.secrets.map(x => [x.namespace, x.kind, x.name, x.container, x.image, x.counts.critical, x.counts.high, x.counts.medium, x.counts.low]))
    throw Object.assign(new Error(`kind: ${CSV_KINDS.join(', ')}`), { status: 400 })
}

// ── PDF ──────────────────────────────────────────────────────────────────────
const C = { ink: '#0f172a', muted: '#64748b', line: '#e2e8f0', band: '#0b1220', accent: '#0891b2', crit: '#dc2626', high: '#ea580c', med: '#d97706', low: '#64748b', ok: '#16a34a' }
// the built-in PDF fonts know Latin-1 + a few typographic signs only
const t = (s) => String(s ?? '').replace(/→/g, '->').replace(/[✓✔]/g, 'OK').replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF—–…‘’“”•]/g, '')

/** The scanner in one line + a tone: is what this report shows current? */
export function scannerStatus(s) {
    const vt = s.tools?.vulnerabilities || {}, op = s.tools?.operator, sc = s.tools?.scans
    if (vt.state === 'missing') return { tone: 'bad', text: 'The Trivy Operator is not installed: nothing is scanned.' }
    if (vt.message) return { tone: ['stale', 'stalled'].includes(vt.state) ? 'warn' : 'bad', text: vt.message }
    const parts = [op ? `Trivy Operator ${op.version ? `${op.version} ` : ''}running (${op.ready}/${op.wanted} ready)` : 'Trivy Operator running']
    if (sc) parts.push(`${sc.running} scan${sc.running === 1 ? '' : 's'} running, ${sc.waiting} waiting${sc.failed ? `, ${sc.failed} failed` : ''}`)
    return { tone: sc?.failed ? 'warn' : 'ok', text: parts.join(' · ') }
}

export function securityPdf(s, { clusterName, by, at = new Date().toISOString(), limited = false, settings = null } = {}) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 60, left: 50, right: 50 }, bufferPages: true, info: { Title: t(`Security report — ${clusterName}`), Author: 'KubeEZ', Subject: 'Vulnerabilities, misconfigurations, RBAC risks', CreationDate: new Date(at) } })
        const chunks = []
        doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject)
        const W = doc.page.width - 100, L = 50
        const when = `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`
        const ensure = (h) => { if (doc.y + h > doc.page.height - 70) doc.addPage() }
        const h1 = (x) => { doc.addPage(); doc.fillColor(C.ink).font('Helvetica-Bold').fontSize(17).text(t(x), L, 56); doc.moveTo(L, doc.y + 4).lineTo(L + W, doc.y + 4).strokeColor(C.accent).lineWidth(2).stroke(); doc.moveDown(1) }
        const h2 = (x) => { ensure(90); doc.moveDown(0.5).fillColor(C.ink).font('Helvetica-Bold').fontSize(11.5).text(t(x), L); doc.moveDown(0.25) }
        const p = (x, o = {}) => doc.fillColor(o.color || C.ink).font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size || 9).text(t(x), o.x ?? L, o.y, { width: o.width || W, lineGap: 1.4 })
        const sevColor = (sv) => ({ CRITICAL: C.crit, HIGH: C.high, MEDIUM: C.med, LOW: C.low })[sv] || C.low
        const pill = (label, color, x, y) => {
            doc.font('Helvetica-Bold').fontSize(7)
            const w = doc.widthOfString(label) + 9
            doc.roundedRect(x, y, w, 12, 3).fill(color)
            doc.fillColor('#ffffff').text(label, x + 4.5, y + 3, { lineBreak: false })
            return w
        }
        // a table: cols = [[title, width]], rows of cells; a cell may be { text, color, bold }
        const table = (cols, rows) => {
            const line = (cells, head) => {
                const hs = cells.map((c, i) => { doc.font(head || c?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.8); return doc.heightOfString(t(c?.text ?? c), { width: cols[i][1] - 6 }) })
                const h = Math.max(...hs) + 5
                ensure(h + 4)
                const y = doc.y
                let x = L
                cells.forEach((c, i) => { doc.font(head || c?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.8).fillColor(head ? C.muted : c?.color || C.ink).text(t(c?.text ?? c), x, y, { width: cols[i][1] - 6 }); x += cols[i][1] })
                doc.y = y + h
                doc.moveTo(L, doc.y - 2).lineTo(L + W, doc.y - 2).strokeColor(C.line).lineWidth(0.5).stroke()
            }
            line(cols.map(c => c[0]), true)
            for (const r of rows) line(r)
            doc.moveDown(0.4)
        }

        // ── cover ──────────────────────────────────────────────────────────
        const tt = s.totals, mc = s.misconfig, rb = s.rbacTotals || { roles: 0 }
        doc.rect(0, 0, doc.page.width, 230).fill(C.band)
        doc.fillColor('#67e8f9').font('Helvetica-Bold').fontSize(10).text('KUBEEZ  ·  SECURITY REPORT', L, 60, { characterSpacing: 1.5 })
        doc.fillColor('#ffffff').fontSize(26).text(t(clusterName), L, 84, { width: W })
        doc.fillColor('#cbd5e1').font('Helvetica').fontSize(10.5).text(t(`generated ${when}  ·  by ${by || 'KubeEZ'}${limited ? '  ·  limited to the namespaces of this member' : ''}`), L, doc.y + 6, { width: W })
        doc.fillColor('#94a3b8').fontSize(9).text(t(`Findings of the Trivy Operator${s.newestReport ? ` · newest image scan ${s.newestReport.slice(0, 16).replace('T', ' ')} UTC` : ''}`), L, doc.y + 8, { width: W })
        const st = scannerStatus(s)
        doc.y = 250
        doc.roundedRect(L, doc.y, W, 40, 5).fill(st.tone === 'ok' ? '#f0fdf4' : st.tone === 'warn' ? '#fffbeb' : '#fef2f2')
        doc.fillColor(st.tone === 'ok' ? C.ok : st.tone === 'warn' ? C.med : C.crit).font('Helvetica-Bold').fontSize(8.5).text(t(`Scanner: ${st.text}`), L + 10, 258, { width: W - 20, height: 30, ellipsis: true })
        // cards
        const cards = [['Critical', tt.critical, C.crit], ['High', tt.high, C.high], ['CVEs with a fix', `${tt.fixableCves} / ${tt.cves}`, C.ok], ['Images scanned', s.tools?.runningImages != null ? `${tt.images} of ${s.tools.runningImages}` : tt.images, C.ink],
            ['Misconfigured workloads', mc.workloads, C.med], ['Risky roles (yours)', rb.roles, C.med], ['Images with secrets', s.secrets.length, s.secrets.length ? C.crit : C.ink], ['Medium / low CVEs', `${tt.medium} / ${tt.low}`, C.low]]
        const cw = (W - 30) / 4
        cards.forEach(([label, n, color], i) => {
            const x = L + (i % 4) * (cw + 10), y = 310 + Math.floor(i / 4) * 78
            doc.roundedRect(x, y, cw, 66, 6).lineWidth(1).strokeColor(C.line).stroke()
            doc.fillColor(color).font('Helvetica-Bold').fontSize(20).text(String(n), x + 10, y + 12, { width: cw - 20 })
            doc.fillColor(C.muted).font('Helvetica').fontSize(7.8).text(t(label), x + 10, y + 42, { width: cw - 20 })
        })
        doc.y = 480
        if (settings) p(`Scanner settings: image vulnerabilities ${settings.vulnerabilities === false ? 'off' : 'on'} · misconfigurations ${settings.configAudit === false ? 'off' : 'on'} · RBAC ${settings.rbac === false ? 'off' : 'on'} · secrets ${settings.secrets === false ? 'off' : 'on'} · reports ${settings.severity || 'HIGH'} and up${settings.ignoreUnfixed ? ', only with a fix' : ''}. Images are scanned again every 24 hours.`, { color: C.muted, size: 8 })
        doc.moveDown(0.5)
        p('Critical and high findings are listed one by one with their fix; medium and low are counted. Image vulnerabilities are fixed by updating the image (a newer tag, or rebuilding it on a newer base image) — one updated image fixes every workload that runs it.', { color: C.muted, size: 8 })

        // ── fix first ──────────────────────────────────────────────────────
        h1('What to fix first')
        if (!s.fixFirst.length) p(tt.cves ? 'No critical or high vulnerability has a fix yet — check again after the next scans.' : 'No critical or high vulnerabilities were found.', { size: 10 })
        s.fixFirst.forEach((i, n) => {
            ensure(70)
            p(`${n + 1}.  ${fixTitle(i)}`, { bold: true, size: 10 })
            p(`Removes ${i.fixableCritical} critical and ${i.fixableHigh} high vulnerabilities${i.unfixed ? ` (${i.unfixed} more have no fix yet)` : ''} · runs in ${i.workloadCount} workload${i.workloadCount === 1 ? '' : 's'}: ${i.workloads.slice(0, 6).join(', ')}${i.workloadCount > 6 ? ' …' : ''}`, { color: C.muted, size: 8.3 })
            for (const f of i.fixes.slice(0, 6)) p(`•  ${f.pkg}  ${f.installed} -> ${f.fixed}   (${f.critical} critical, ${f.high} high: ${f.cves.join(', ')})`, { size: 8.3, x: L + 12, width: W - 12 })
            if (i.fixCount > 6) p(`…and ${i.fixCount - 6} more packages`, { size: 8, color: C.muted, x: L + 12 })
            p(`How: ${fixAdvice(i)}`, { size: 8.3, color: C.ok })
            doc.moveDown(0.5)
        })

        // ── vulnerabilities ────────────────────────────────────────────────
        h1('Critical and high vulnerabilities')
        if (!s.cves.length) p('None found.')
        else table([['Severity', 52], ['CVE', 92], ['Package', 105], ['Fixed in', 80], ['Where', 166]],
            s.cves.map(c => [{ text: c.severity, color: sevColor(c.severity), bold: true }, `${c.id}${c.score ? ` (${c.score})` : ''}`, c.packages.join(', '), c.fixed.length ? { text: c.fixed.join(', '), color: C.ok } : { text: 'no fix yet', color: C.muted }, `${c.workloads} workload${c.workloads === 1 ? '' : 's'} · ${c.images.join(', ')}`]))
        if (s.cveTotal > s.cves.length) p(`The ${s.cves.length} most severe of ${s.cveTotal} — the CSV export has all of them.`, { color: C.muted, size: 8 })

        h2('Images')
        table([['Image', 190], ['Critical', 45], ['High', 40], ['Medium', 45], ['Low', 40], ['Workloads', 135]],
            s.images.map(i => [i.image, { text: String(i.counts.critical), color: i.counts.critical ? C.crit : C.muted, bold: !!i.counts.critical }, { text: String(i.counts.high), color: i.counts.high ? C.high : C.muted }, String(i.counts.medium), String(i.counts.low), `${i.workloadCount}: ${i.workloads.slice(0, 3).join(', ')}${i.workloadCount > 3 ? ' …' : ''}`]))

        // ── misconfigurations ──────────────────────────────────────────────
        const mis = s.workloads.filter(w => w.misconfig?.checks?.length)
        h1('Misconfigurations')
        p(`${mc.critical} critical, ${mc.high} high, ${mc.medium} medium, ${mc.low} low failed checks. Critical and high, per workload, with the fix:`, { color: C.muted })
        doc.moveDown(0.4)
        for (const w of mis) {
            ensure(40)
            p(`${w.namespace} / ${w.kind} ${w.name}`, { bold: true, size: 9.5 })
            for (const k of w.misconfig.checks) {
                ensure(28)
                const y = doc.y
                pill(k.severity, sevColor(k.severity), L + 8, y)
                p(`${k.id}  ${k.title}`, { x: L + 70, y: y + 1, width: W - 70, size: 8.3 })
                if (k.fix) p(`Fix: ${k.fix}`, { x: L + 70, width: W - 70, size: 7.8, color: C.muted })
                doc.moveDown(0.2)
            }
            doc.moveDown(0.4)
        }
        if (!mis.length) p('No critical or high misconfigurations.')

        // ── RBAC ───────────────────────────────────────────────────────────
        h1('RBAC risks')
        const own = s.rbac.filter(r => !r.builtin), builtin = s.rbac.filter(r => r.builtin)
        p('Roles that give more than they likely should (secrets, wildcards, pods/exec, escalation). Narrow them to what the workload needs.', { color: C.muted })
        if (builtin.length) p(`Not listed one by one: ${builtin.length} of Kubernetes' own roles (cluster-admin, admin, edit, system:…) — powerful by design and managed by Kubernetes. Check who is bound to them instead.`, { color: C.muted, size: 8 })
        doc.moveDown(0.4)
        for (const r of own) {
            ensure(40)
            p(`${r.namespace ? `${r.namespace} / ` : 'cluster-wide / '}${r.kind} ${r.name}`, { bold: true, size: 9.5 })
            for (const k of r.checks) {
                ensure(28)
                const y = doc.y
                pill(k.severity, sevColor(k.severity), L + 8, y)
                p(`${k.id}  ${k.title}`, { x: L + 70, y: y + 1, width: W - 70, size: 8.3 })
                if (k.fix) p(`Fix: ${k.fix}`, { x: L + 70, width: W - 70, size: 7.8, color: C.muted })
                doc.moveDown(0.2)
            }
            doc.moveDown(0.4)
        }
        if (!own.length) p(s.tools?.rbac?.state === 'ok' ? 'No risky roles of your own found.' : 'RBAC scanning is off or not available.')

        // ── secrets ────────────────────────────────────────────────────────
        h2('Secrets left in images')
        if (s.secrets.length) {
            p('Passwords, keys or tokens were found inside these images. Remove them from the image, rotate them, and pass them as Kubernetes Secrets instead. (The secrets themselves are never read by KubeEZ.)', { color: C.muted })
            table([['Workload', 160], ['Image', 190], ['Critical', 45], ['High', 40], ['Med/Low', 50]],
                s.secrets.map(x => [`${x.namespace} / ${x.kind} ${x.name}`, x.image, { text: String(x.counts.critical), color: x.counts.critical ? C.crit : C.muted }, String(x.counts.high), `${x.counts.medium}/${x.counts.low}`]))
        } else p(s.tools?.secrets?.state === 'ok' ? 'None found.' : 'Secret scanning is off or not available.')

        // footer on every page
        const range = doc.bufferedPageRange()
        for (let i = range.start; i < range.start + range.count; i++) {
            doc.switchToPage(i)
            const y = doc.page.height - 40
            doc.page.margins.bottom = 0
            doc.fillColor(C.muted).font('Helvetica').fontSize(7.2)
                .text(t(`KubeEZ security report · ${clusterName} · ${when}`), L, y, { width: W - 60, lineBreak: false })
                .text(`${i + 1} / ${range.count}`, L + W - 60, y, { width: 60, align: 'right', lineBreak: false })
        }
        doc.end()
    })
}
