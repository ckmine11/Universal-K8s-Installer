// "Repair" after a failed job runs on the FIRST control-plane. `kubeadm reset` there
// is right for a new install that never came up — on a cluster that runs (servers
// added, an upgrade, add-ons, a resume) it would destroy the control plane.
// → null when the fix may run, or why not.
export function fixProblem(fixAction, installation) {
    if (fixAction !== 'fix_kube_reset') return null
    const fresh = !installation?.mode || installation.mode === 'install'
    if (fresh && installation?.status === 'failed') return null
    return 'KubeEZ does not reset a control-plane that may be running a cluster. If the new server already has Kubernetes on it, run "sudo kubeadm reset" on that server, then try again.'
}
