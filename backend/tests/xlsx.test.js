// The Excel writer: a real ZIP with the workbook parts, inline strings, styles, frozen header, filters
import { test } from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { xlsx, col, crc32 } from '../src/utils/xlsx.js'

// read every entry of a ZIP back (central directory → local header → inflate), checking the CRC
function unzip(buf) {
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    const n = buf.readUInt16LE(end + 10), out = {}
    let p = buf.readUInt32LE(end + 16)
    for (let i = 0; i < n; i++) {
        assert.equal(buf.readUInt32LE(p), 0x02014b50)
        const crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42)
        const name = buf.toString('utf8', p + 46, p + 46 + nl)
        const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28)
        const data = zlib.inflateRawSync(buf.subarray(off + 30 + lnl + lel, off + 30 + lnl + lel + size))
        assert.equal(crc32(data), crc, name)
        out[name] = data.toString('utf8')
        p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
    }
    return out
}

test('column letters', () => assert.deepEqual([0, 25, 26, 27, 701, 702].map(col), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']))

test('a workbook: parts, sheets, cells, styles, header, filters, escaping', () => {
    const buf = xlsx([
        { name: 'Summary', rows: [[{ v: 'Report', style: 'title' }], ['Critical', 3]], header: false },
        { name: 'Vulns: all/[x]', rows: [['Severity', 'CVE', 'Score'], [{ v: 'CRITICAL', style: 'critical' }, 'CVE-1 <a&b>', 9.8], ['HIGH', '=cmd()', null]], widths: [10, 20, 8] }
    ])
    assert.equal(buf.readUInt32LE(0), 0x04034b50)
    const f = unzip(buf)
    for (const p of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'docProps/core.xml']) assert.ok(f[p], p)
    assert.match(f['xl/workbook.xml'], /<sheet name="Summary" sheetId="1" r:id="rId1"\/><sheet name="Vulns  all  x " sheetId="2"/)
    const s2 = f['xl/worksheets/sheet2.xml']
    assert.match(s2, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/)
    assert.match(s2, /<autoFilter ref="A1:C3"\/>/)
    assert.match(s2, /<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Severity/, 'the header row is styled')
    assert.match(s2, /<c r="A2" s="4" t="inlineStr">.*CRITICAL/)
    assert.match(s2, /CVE-1 &lt;a&amp;b&gt;/)
    assert.match(s2, /<c r="C2" s="0"><v>9.8<\/v><\/c>/)
    assert.match(s2, /<t xml:space="preserve">=cmd\(\)<\/t>/, 'a formula-looking text stays text')
    assert.match(s2, /<col min="2" max="2" width="20" customWidth="1"\/>/)
    assert.doesNotMatch(f['xl/worksheets/sheet1.xml'], /pane|autoFilter/)
    assert.match(f['xl/styles.xml'], /<cellXfs count="11">/)
})
