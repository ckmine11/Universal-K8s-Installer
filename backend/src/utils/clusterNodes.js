// How many nodes a cluster has: a connected (imported) cluster reports the number,
// one made by KubeEZ has its servers listed.
export const clusterNodes = (c) => c?.nodeCount ?? ((c?.masterNodes?.length || 0) + (c?.workerNodes?.length || 0))
export const totalNodes = (clusters) => clusters.reduce((n, c) => n + clusterNodes(c), 0)
