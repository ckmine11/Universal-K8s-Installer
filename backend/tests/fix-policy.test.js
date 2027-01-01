import test from 'node:test'
import assert from 'node:assert/strict'
import { fixProblem } from '../src/utils/fixPolicy.js'

test('a control-plane reset is only for a new install that failed', () => {
    assert.equal(fixProblem('fix_kube_reset', { status: 'failed' }), null)
    assert.equal(fixProblem('fix_kube_reset', { mode: 'install', status: 'failed' }), null)
    for (const mode of ['scale', 'upgrade', 'resume', 'addon-only', 'addon-reinstall']) assert.match(fixProblem('fix_kube_reset', { mode, status: 'failed' }), /does not reset/)
    assert.match(fixProblem('fix_kube_reset', { mode: 'install', status: 'completed' }), /does not reset/)
    assert.equal(fixProblem('fix_dns_resolv', { mode: 'scale', status: 'failed' }), null)
})
