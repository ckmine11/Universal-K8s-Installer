// What the wizard sends for a node: only what an install needs (no check results or UI
// state). A non-root login whose sudo rule the person sets up themselves carries
// sudoSetup: false — KubeEZ then writes nothing to /etc/sudoers.d on that node.
export function nodesForInstall(nodes, { sudoSetup = true } = {}) {
    return (nodes || []).map(node => ({
        ip: node.ip,
        username: node.username,
        password: node.password,
        sshKey: node.sshKey,
        hostname: node.hostname,
        ...(node.username && node.username !== 'root' && sudoSetup === false ? { sudoSetup: false } : {})
    }))
}
