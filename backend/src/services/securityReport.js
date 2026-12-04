import PDFDocument from 'pdfkit'
import { xlsx } from '../utils/xlsx.js'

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

const SEV_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']
const bySeverity = (a, b) => SEV_ORDER.indexOf(a) - SEV_ORDER.indexOf(b)
const dt = (iso) => iso ? String(iso).slice(0, 16).replace('T', ' ') + ' UTC' : ''

/** One list as a table: { head, rows, widths, sev } — sev: the column holding the severity (for colours). Worst first. */
export function securityTable(s, kind) {
    if (kind === 'vulnerabilities') return {
        head: ['Namespace', 'Kind', 'Workload', 'Container', 'Image', 'Severity', 'CVE', 'Score', 'Package', 'Installed version', 'Fixed in', 'Title', 'Scanned at', 'Advisory'],
        widths: [16, 12, 26, 16, 40, 10, 18, 7, 22, 18, 18, 50, 18, 45], sev: 5,
        // a full read brings the medium / low findings too (w.more)
        rows: s.workloads.flatMap(w => [...w.vulns, ...(w.more || [])].map(v => {
            const c = w.containers.find(x => x.container === v.container)
            return [w.namespace, w.kind, w.name, v.container, c?.image, v.severity, v.id, v.score, v.pkg, v.installed, v.fixed || 'no fix yet', v.title, dt(c?.updatedAt), advisoryUrl(v.id)]
        })).sort((a, b) => bySeverity(a[5], b[5]) || (b[7] || 0) - (a[7] || 0) || (a[10] === 'no fix yet') - (b[10] === 'no fix yet'))
    }
    if (kind === 'images') return {
        head: ['Image', 'Critical', 'High', 'Medium', 'Low', 'Critical with a fix', 'High with a fix', 'Without a fix', 'Workloads', 'Package upgrades', 'How to fix', 'Scanned at'],
        widths: [45, 9, 8, 9, 8, 12, 12, 11, 40, 60, 60, 18],
        rows: s.images.map(i => [i.image, i.counts.critical, i.counts.high, i.counts.medium, i.counts.low, i.fixableCritical, i.fixableHigh, i.unfixed, i.workloads.join(' '), i.fixes.map(f => `${f.pkg} ${f.installed} -> ${f.fixed}`).join('; '), fixAdvice(i), dt(i.updatedAt)])
    }
    if (kind === 'misconfigurations') return {
        head: ['Namespace', 'Kind', 'Name', 'Severity', 'Check', 'Title', 'How to fix', 'Critical', 'High', 'Medium', 'Low'],
        widths: [16, 12, 28, 10, 10, 45, 60, 8, 8, 8, 8], sev: 3,
        rows: s.workloads.filter(w => w.misconfig).flatMap(w => (w.misconfig.checks.length ? w.misconfig.checks : [null]).map(k =>
            [w.namespace, w.kind, w.name, k?.severity, k?.id, k?.title, k?.fix, w.misconfig.counts.critical, w.misconfig.counts.high, w.misconfig.counts.medium, w.misconfig.counts.low]))
            .sort((a, b) => bySeverity(a[3], b[3]))
    }
    if (kind === 'rbac') return {
        head: ['Scope', 'Kind', 'Name', 'Built-in', 'Severity', 'Check', 'Title', 'How to fix'],
        widths: [18, 14, 36, 9, 10, 10, 45, 60], sev: 4,
        rows: s.rbac.flatMap(r => (r.checks.length ? r.checks : [null]).map(k => [r.namespace || 'cluster-wide', r.kind, r.nameFromReport ? `${r.name} (a system: role; name not in the report)` : r.name, r.builtin ? 'yes' : 'no', k?.severity, k?.id, k?.title, k?.fix]))
            .sort((a, b) => (a[3] === 'yes') - (b[3] === 'yes') || bySeverity(a[4], b[4]))
    }
    if (kind === 'secrets') return {
        head: ['Namespace', 'Kind', 'Workload', 'Container', 'Image', 'Critical', 'High', 'Medium', 'Low'],
        widths: [16, 12, 28, 16, 45, 8, 8, 8, 8],
        rows: s.secrets.map(x => [x.namespace, x.kind, x.name, x.container, x.image, x.counts.critical, x.counts.high, x.counts.medium, x.counts.low])
    }
    throw Object.assign(new Error(`kind: ${CSV_KINDS.join(', ')}`), { status: 400 })
}

export function securityCsv(s, kind) {
    const tb = securityTable(s, kind)
    return csv(tb.head, tb.rows)
}

// ── Excel: every list in one workbook, worst first, coloured ───────────────────
const SEV_STYLE = { CRITICAL: 'critical', HIGH: 'high', MEDIUM: 'medium', LOW: 'low' }
export function securityXlsx(s, { clusterName, by, at = new Date().toISOString(), limited = false, trend = null } = {}) {
    const tt = s.totals, st = scannerStatus(s)
    const sign = (n) => n > 0 ? `+${n}` : String(n)
    const summary = [
        [{ v: `Security report — ${clusterName}`, style: 'title' }],
        [{ v: `Generated ${dt(at)} by ${by || 'KubeEZ'}${limited ? ' · limited to the namespaces of this member' : ''} · findings of the Trivy Operator`, style: 'muted' }],
        [],
        [{ v: 'Scanner', style: 'bold' }, { v: st.text, style: st.tone === 'ok' ? 'ok' : st.tone === 'warn' ? 'medium' : 'critical' }],
        [{ v: 'Newest image scan', style: 'bold' }, dt(s.newestReport)],
        [],
        [{ v: 'Totals', style: 'bold' }, { v: 'Count', style: 'bold' }],
        ['Critical CVEs', { v: tt.critical, style: tt.critical ? 'critical' : 'normal' }],
        ['High CVEs', { v: tt.high, style: tt.high ? 'high' : 'normal' }],
        ['Medium CVEs', tt.medium], ['Low CVEs', tt.low],
        ['Different critical / high CVEs', tt.cves], ['… of them with a fix', { v: tt.fixableCves, style: 'ok' }],
        ['Images scanned', tt.images], ...(s.tools?.runningImages != null ? [['Images running', s.tools.runningImages]] : []),
        ['Misconfigured workloads (critical / high)', s.misconfig.workloads],
        ['Risky roles (yours)', s.rbacTotals?.roles || 0],
        ['Images with secrets', { v: s.secrets.length, style: s.secrets.length ? 'critical' : 'normal' }],
        ...(trend?.week ? [[], [{ v: `Change since ${trend.week.from}`, style: 'bold' }], ['Critical', sign(trend.week.critical)], ['High', sign(trend.week.high)], ['With a fix', sign(trend.week.fixable)]] : []),
        [],
        [{ v: 'Sheets', style: 'bold' }],
        ['Fix first', 'The images to update first — each removes the most critical / high vulnerabilities that have a fix'],
        ['Vulnerabilities', 'Every vulnerability per workload and container, worst first, with the fixed version and the advisory'],
        ['Images', 'Per image: counts, what has a fix, the package upgrades and how to fix'],
        ['Misconfigurations', 'Failed configuration checks per workload, with the fix'],
        ['RBAC', 'Risky roles — yours first, then the built-in ones'],
        ['Secrets', 'Images with passwords / keys inside (the secrets themselves are never read)'],
        [],
        [{ v: 'Tip: every sheet has filters in its header row — filter Severity to CRITICAL, or "Fixed in" to everything except "no fix yet".', style: 'muted' }]
    ]
    const fix = [['#', 'What to do', 'Critical fixed', 'High fixed', 'Without a fix', 'Workloads', 'Package upgrades', 'How']]
    s.fixFirst.forEach((i, n) => fix.push([n + 1, { v: fixTitle(i), style: 'bold' }, { v: i.fixableCritical, style: i.fixableCritical ? 'critical' : 'normal' }, { v: i.fixableHigh, style: i.fixableHigh ? 'high' : 'normal' }, i.unfixed, i.workloads.join(' '), i.fixes.map(f => `${f.pkg} ${f.installed} -> ${f.fixed}`).join('; '), fixAdvice(i)]))
    const sheet = (name, kind) => {
        const tb = securityTable(s, kind)
        const rows = tb.rows.map(r => r.map((v, i) => i === tb.sev && SEV_STYLE[v] ? { v, style: SEV_STYLE[v] } : v === 'no fix yet' ? { v, style: 'muted' } : v))
        return { name, rows: [tb.head, ...rows], widths: tb.widths }
    }
    return xlsx([
        { name: 'Summary', rows: summary, widths: [42, 90], header: false },
        { name: 'Fix first', rows: fix, widths: [5, 55, 13, 11, 12, 40, 70, 70] },
        sheet('Vulnerabilities', 'vulnerabilities'), sheet('Images', 'images'), sheet('Misconfigurations', 'misconfigurations'), sheet('RBAC', 'rbac'), sheet('Secrets', 'secrets')
    ], { title: `Security report — ${clusterName}` })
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

export function securityPdf(s, { clusterName, by, at = new Date().toISOString(), limited = false, settings = null, trend = null } = {}) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 60, left: 50, right: 50 }, bufferPages: true, info: { Title: t(`Security report — ${clusterName}`), Author: 'KubeEZ', Subject: 'Vulnerabilities, misconfigurations, RBAC risks', CreationDate: new Date(at) } })
        const chunks = []
        doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject)
        const W = doc.page.width - 100, L = 50
        const when = `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`
        const ensure = (h) => { if (doc.y + h > doc.page.height - 70) doc.addPage() }
        const sections = []
        const h1 = (x) => { doc.addPage(); x = `${sections.length + 1}.  ${x}`; sections.push({ title: x, page: doc.bufferedPageRange().count }); doc.fillColor(C.ink).font('Helvetica-Bold').fontSize(17).text(t(x), L, 56); doc.moveTo(L, doc.y + 4).lineTo(L + W, doc.y + 4).strokeColor(C.accent).lineWidth(2).stroke(); doc.moveDown(1) }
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
            let zebra = 0
            const line = (cells, head) => {
                const hs = cells.map((c, i) => { doc.font(head || c?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.8); return doc.heightOfString(t(c?.text ?? c), { width: cols[i][1] - 6 }) })
                const h = Math.max(...hs) + 5
                if (doc.y + h + 4 > doc.page.height - 70) { doc.addPage(); if (!head) line(cols.map(c => c[0]), true) }
                const y = doc.y
                if (head) doc.rect(L, y - 2, W, h).fill('#f1f5f9')
                else if (zebra++ % 2) doc.rect(L, y - 2, W, h).fill('#f8fafc')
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
        // severity distribution of the CVE findings
        const parts = [['Critical', tt.critical, C.crit], ['High', tt.high, C.high], ['Medium', tt.medium, C.med], ['Low', tt.low, C.low]]
        const sum = parts.reduce((a, x) => a + (x[1] || 0), 0)
        if (sum) {
            let bx = L
            for (const [, n, color] of parts) { const w = W * (n || 0) / sum; if (w > 0) { doc.rect(bx, 470, Math.max(w - 1, 0.5), 9).fill(color); bx += w } }
            let lx = L
            doc.font('Helvetica').fontSize(7.5)
            for (const [label, n, color] of parts) { doc.rect(lx, 485, 7, 7).fill(color); doc.fillColor(C.muted).text(`${label} ${n}`, lx + 10, 485, { lineBreak: false }); lx += 80 }
        }
        doc.y = 505
        if (trend?.week) { const sg = (n) => n > 0 ? `+${n}` : String(n); p(`Change since ${trend.week.from}: critical ${sg(trend.week.critical)}, high ${sg(trend.week.high)}, CVEs with a fix ${sg(trend.week.fixable)}`, { bold: true, size: 9, color: trend.week.critical < 0 ? C.ok : trend.week.critical > 0 ? C.crit : C.ink }); doc.moveDown(0.3) }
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

        // contents on the cover
        doc.switchToPage(0)
        let cy = 622
        doc.fillColor(C.ink).font('Helvetica-Bold').fontSize(10).text('Contents', L, cy); cy += 16
        for (const x of sections) {
            doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(t(x.title), L + 8, cy, { lineBreak: false })
            doc.fillColor(C.muted).text(`page ${x.page}`, L, cy, { width: W, align: 'right', lineBreak: false })
            doc.moveTo(L + 8, cy + 12).lineTo(L + W, cy + 12).strokeColor(C.line).lineWidth(0.4).stroke()
            cy += 17
        }
        doc.fillColor(C.muted).font('Helvetica').fontSize(7.8).text('The same findings as a spreadsheet: Security → Download → Excel workbook (every list, with filters) or CSV per list.', L, cy + 6, { width: W })

        // footer on every page
        const range = doc.bufferedPageRange()
        for (let i = range.start; i < range.start + range.count; i++) {
            doc.switchToPage(i)
            const y = doc.page.height - 40
            doc.page.margins.bottom = 0
            if (i > range.start) { doc.fillColor(C.muted).font('Helvetica').fontSize(7.2).text(t(`KUBEEZ SECURITY REPORT  ·  ${clusterName}`), L, 30, { width: W, align: 'right', lineBreak: false, characterSpacing: 0.6 }) }
            doc.fillColor(C.muted).font('Helvetica').fontSize(7.2)
                .text(t(`KubeEZ security report · ${clusterName} · ${when}`), L, y, { width: W - 60, lineBreak: false })
                .text(`${i + 1} / ${range.count}`, L + W - 60, y, { width: 60, align: 'right', lineBreak: false })
        }
        doc.end()
    })
}

// ── One list as a PDF (landscape table): every list of the Security page, and compliance ──
const LIST_PDF = {
    vulnerabilities: { title: 'Vulnerabilities', cols: [['Severity', 58, 5], ['CVE', 100, 6], ['Score', 34, 7], ['Package', 100, 8], ['Installed', 78, 9], ['Fixed in', 82, 10], ['Workload', 130, (r) => `${r[0]}/${r[2]} (${r[3]})`], ['Image', 200, 4]] },
    images: { title: 'Images', cols: [['Image', 190, 0], ['Crit', 32, 1], ['High', 32, 2], ['Med', 32, 3], ['Low', 32, 4], ['Fixable C/H', 52, (r) => `${r[5]} / ${r[6]}`], ['Workloads', 150, 8], ['Package upgrades', 262, 9]] },
    misconfigurations: { title: 'Misconfigurations', cols: [['Severity', 58, 3], ['Workload', 150, (r) => `${r[0]}/${r[2]} (${r[1]})`], ['Check', 50, 4], ['Title', 200, 5], ['How to fix', 324, 6]] },
    rbac: { title: 'RBAC risks', cols: [['Severity', 58, 4], ['Role', 190, (r) => `${r[0]} / ${r[1]} ${r[2]}${r[3] === 'yes' ? ' (built-in)' : ''}`], ['Check', 50, 5], ['Title', 190, 6], ['How to fix', 294, 7]] },
    secrets: { title: 'Secrets in images', cols: [['Workload', 200, (r) => `${r[0]}/${r[2]} (${r[1]})`], ['Container', 100, 3], ['Image', 302, 4], ['Crit', 45, 5], ['High', 45, 6], ['Med / Low', 90, (r) => `${r[7]} / ${r[8]}`]] }
}
export const LIST_PDF_KINDS = Object.keys(LIST_PDF)

/** A landscape table PDF: title, subtitle lines, columns [[title, width]], rows of cells; sev = the severity column */
export function tablePdf({ title, subtitle = [], cols, rows, sev = -1, footer }) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 40, bottom: 40, left: 30, right: 30 }, bufferPages: true, info: { Title: t(title), Author: 'KubeEZ' } })
        const chunks = []
        doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject)
        const L = 30, W = doc.page.width - 60, bottom = doc.page.height - 50
        const scale = W / cols.reduce((a, c) => a + c[1], 0)
        const widths = cols.map(c => c[1] * scale)
        doc.rect(0, 0, doc.page.width, 70).fill(C.band)
        doc.fillColor('#67e8f9').font('Helvetica-Bold').fontSize(8.5).text('KUBEEZ', L, 18, { characterSpacing: 1.5 })
        doc.fillColor('#ffffff').fontSize(17).text(t(title), L, 31, { width: W })
        doc.y = 82
        for (const line of subtitle) doc.fillColor(C.muted).font('Helvetica').fontSize(8.5).text(t(line), L, doc.y, { width: W })
        doc.moveDown(0.6)
        let zebra = 0
        const line = (cells, head) => {
            doc.font(head ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.6)
            const h = Math.max(...cells.map((c, i) => doc.heightOfString(t(c), { width: widths[i] - 6 }))) + 6
            if (doc.y + h > bottom) { doc.addPage(); doc.y = 40; if (!head) line(cols.map(c => c[0]), true) }
            const y = doc.y
            if (head) doc.rect(L, y - 2, W, h).fill('#e2e8f0')
            else if (zebra++ % 2) doc.rect(L, y - 2, W, h).fill('#f8fafc')
            let x = L
            cells.forEach((c, i) => {
                const sv = !head && i === sev ? String(c) : null
                doc.font(head || sv ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.6).fillColor(head ? C.ink : sv ? ({ CRITICAL: C.crit, HIGH: C.high, MEDIUM: C.med, LOW: C.low })[sv] || C.ink : c === 'no fix yet' ? C.muted : C.ink)
                doc.text(t(c), x + 3, y, { width: widths[i] - 6 })
                x += widths[i]
            })
            doc.y = y + h
        }
        line(cols.map(c => c[0]), true)
        if (!rows.length) doc.fillColor(C.muted).font('Helvetica').fontSize(9).text('Nothing found.', L, doc.y + 6)
        for (const r of rows) line(r.map(c => String(c ?? '')))
        const range = doc.bufferedPageRange()
        for (let i = range.start; i < range.start + range.count; i++) {
            doc.switchToPage(i)
            doc.page.margins.bottom = 0
            doc.fillColor(C.muted).font('Helvetica').fontSize(7).text(t(footer || title), L, doc.page.height - 26, { width: W - 60, lineBreak: false })
                .text(`${i + 1} / ${range.count}`, L + W - 60, doc.page.height - 26, { width: 60, align: 'right', lineBreak: false })
        }
        doc.end()
    })
}

/** One list of the Security page as a PDF table — the same rows as its CSV, worst first */
export function securityListPdf(s, kind, { clusterName, by, at = new Date().toISOString(), limited = false } = {}) {
    const spec = LIST_PDF[kind]
    if (!spec) throw Object.assign(new Error(`kind: ${LIST_PDF_KINDS.join(', ')}`), { status: 400 })
    const tb = securityTable(s, kind)
    const pick = (r) => spec.cols.map(([, , k]) => typeof k === 'function' ? k(r) : r[k])
    const sevAt = spec.cols.findIndex(c => c[0] === 'Severity')
    const counts = {}
    if (sevAt >= 0) for (const r of tb.rows) { const v = pick(r)[sevAt]; counts[v] = (counts[v] || 0) + 1 }
    return tablePdf({
        title: `${spec.title} — ${clusterName}`,
        subtitle: [`${tb.rows.length} rows${Object.keys(counts).length ? ` · ${SEV_ORDER.filter(k => counts[k]).map(k => `${k.toLowerCase()} ${counts[k]}`).join(' · ')}` : ''} · worst first · read from the cluster ${dt(at)} by ${by || 'KubeEZ'}${limited ? ' · your namespaces only' : ''}`,
            'Every column (advisory links, scan times) is in the Excel workbook / CSV of the same list.'],
        cols: spec.cols, rows: tb.rows.map(pick), sev: sevAt, footer: `KubeEZ · ${spec.title} · ${clusterName} · ${dt(at)}`
    })
}
