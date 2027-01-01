import fs from 'fs'
import path from 'path'

// A JSON data file → its content; {} only when the file does not exist yet.
// A file that is there but cannot be read (damaged, permissions, disk) is an
// error, never "empty": the next save would write over it and lose what it
// holds — for the offsite backups that is the only key that opens them.
// list: the file holds a list ([] when it does not exist yet)
export function readStoreSync(file, { list = false } = {}) {
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch (e) {
        if (e.code === 'ENOENT') return list ? [] : {}
        throw unreadable(file, e)
    }
    try {
        const v = JSON.parse(text)
        if (!v || typeof v !== 'object' || Array.isArray(v) !== list) throw new Error('not a settings file')
        return v
    } catch (e) { throw unreadable(file, e) }
}
const unreadable = (file, e) => {
    console.error(`[store] ${file} cannot be read: ${e.message}`)
    return Object.assign(new Error(`The server's data file ${path.basename(file)} cannot be read (it may be damaged). Nothing was changed — restore that file from a server backup.`), { status: 500, code: 'STORE_UNREADABLE' })
}
