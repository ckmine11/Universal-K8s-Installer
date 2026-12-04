import zlib from 'zlib'

// A small Excel (.xlsx) writer — no dependency: sheets of rows, a header row
// (bold, dark, frozen, with filters), column widths, a few cell styles, and
// the ZIP container around it (deflate). Enough for exports people open in
// Excel, LibreOffice or Google Sheets.
//
// sheets: [{ name, rows: [[cell…]…], widths?: [n…], header?: true, title?: boolean }]
// cell: string | number | null | { v, style } — style: 'header' | 'title' | 'bold' | 'critical' | 'high' | 'medium' | 'low' | 'ok' | 'muted' | 'wrap'

export const STYLES = ['normal', 'header', 'title', 'bold', 'critical', 'high', 'medium', 'low', 'ok', 'muted', 'wrap']
const FONTS = [
    '<font><sz val="10"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    '<font><b/><sz val="15"/><color rgb="FF0F172A"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFDC2626"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFEA580C"/><name val="Calibri"/></font>',
    '<font><sz val="10"/><color rgb="FFB45309"/><name val="Calibri"/></font>',
    '<font><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/></font>',
    '<font><sz val="10"/><color rgb="FF16A34A"/><name val="Calibri"/></font>'
]
// style index → [fontId, fillId, wrap]
const XF = { normal: [0, 0, 0], header: [1, 2, 1], title: [2, 0, 0], bold: [3, 0, 0], critical: [4, 0, 0], high: [5, 0, 0], medium: [6, 0, 0], low: [7, 0, 0], ok: [8, 0, 0], muted: [7, 0, 0], wrap: [0, 0, 1] }

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="${FONTS.length}">${FONTS.join('')}</fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${STYLES.length}">${STYLES.map(k => { const [f, fill, wrap] = XF[k]; return `<xf numFmtId="0" fontId="${f}" fillId="${fill}" borderId="0" xfId="0"${f ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''} applyAlignment="1"><alignment vertical="top"${wrap ? ' wrapText="1"' : ''}/></xf>` }).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

// XML text: escaped, without the control characters XML forbids
const x = (s) => String(s ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const col = (n) => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }
const sheetName = (n, used) => { let s = String(n).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet'; let k = s, i = 2; while (used.has(k.toLowerCase())) k = `${s.slice(0, 28)} ${i++}`; used.add(k.toLowerCase()); return k }

function sheetXml({ rows, widths = [], header = true }) {
    const width = Math.max(1, ...rows.map(r => r.length))
    const cell = (c, ci, ri) => {
        const ref = `${col(ci)}${ri + 1}`
        const o = c !== null && typeof c === 'object' ? c : { v: c }
        const style = header && ri === 0 ? 'header' : o.style || 'normal'
        const s = STYLES.indexOf(style)
        if (o.v === null || o.v === undefined || o.v === '') return s ? `<c r="${ref}" s="${s}"/>` : ''
        if (typeof o.v === 'number' && Number.isFinite(o.v)) return `<c r="${ref}" s="${s}"><v>${o.v}</v></c>`
        // a text cell is never a formula: inline string
        return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(String(o.v).slice(0, 32000))}</t></is></c>`
    }
    const data = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => cell(c, ci, ri)).join('')}</row>`).join('')
    const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''
    const views = header ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
    const filter = header && rows.length > 1 ? `<autoFilter ref="A1:${col(width - 1)}${rows.length}"/>` : ''
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${views}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${data}</sheetData>${filter}</worksheet>`
}

/** The workbook as a Buffer */
export function xlsx(sheets, { title = 'KubeEZ export', author = 'KubeEZ' } = {}) {
    const used = new Set()
    const names = sheets.map(s => sheetName(s.name, used))
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
    const files = [
        ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
        ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
        ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:creator>${x(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`],
        ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.some(s => s.header !== false) ? `<definedNames>${sheets.map((s, i) => s.header !== false && s.rows.length > 1 ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(names[i].replace(/'/g, "''"))}'!$A$1:$${col(Math.max(1, ...s.rows.map(r => r.length)) - 1)}$${s.rows.length}</definedName>` : '').join('')}</definedNames>` : ''}</workbook>`],
        ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
        ['xl/styles.xml', STYLES_XML],
        ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml({ ...s, header: s.header !== false })])
    ]
    return zip(files)
}

// ── ZIP (deflate) ────────────────────────────────────────────────────────────
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
export const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }

export function zip(files) {
    const locals = [], centrals = []
    let offset = 0
    for (const [name, content] of files) {
        const data = Buffer.from(content, 'utf8'), packed = zlib.deflateRawSync(data), nm = Buffer.from(name, 'utf8'), crc = crc32(data)
        const lh = Buffer.alloc(30)
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8)
        lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12)   // 1980-01-01
        lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(0, 28)
        const ch = Buffer.alloc(46)
        ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10)
        ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24)
        ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(offset, 42)
        locals.push(lh, nm, packed); centrals.push(ch, nm)
        offset += 30 + nm.length + packed.length
    }
    const cd = Buffer.concat(centrals)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
    return Buffer.concat([...locals, cd, end])
}
