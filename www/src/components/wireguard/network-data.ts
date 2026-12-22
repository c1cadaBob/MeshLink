import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { GetNetworkTopologyResponse } from "@/lib/pb/api_wg"
import {
  networkMembersOptions,
  networkAgentsOptions,
  networkLinksOptions,
  networkTopologyOptions,
} from "@/lib/query/wireguard"
import { pairConnections } from "@/lib/wireguard-connections"
export function useNetworkData(
  id: string,
  active = true,
  membersActive = true
) {
  // 视图停留期间继续刷新候选和选路，避免保留已失效的握手状态。
  const refetchInterval = active ? 30_000 : false
  const members = useQuery({
    refetchInterval,
    ...networkMembersOptions(id),
    enabled: membersActive && !!id,
  })
  const agents = useQuery({
    refetchInterval,
    ...networkAgentsOptions(),
    enabled: membersActive && !!id,
  })
  const displayMembers = useMemo(
    () =>
      (members.data ?? []).map((member) =>
        member.memberKind === "external"
          ? member
          : {
              ...member,
              displayName:
                agents.data?.find((agent) => agent.agentId === member.agentId)
                  ?.name ?? member.displayName,
            }
      ),
    [members.data, agents.data]
  )
  const enabled = active && !!id && !!members.data?.length
  const links = useQuery({
    ...networkLinksOptions(id),
    enabled: active && !!id,
  })
  const planned = useQuery({
    ...networkTopologyOptions(id, true),
    enabled,
    refetchInterval,
  })
  const candidates = useQuery({
    ...networkTopologyOptions(id, false),
    enabled,
    refetchInterval,
  })
  // 查询失败时 React Query 可能仍有上次成功的数据，不用旧快照继续高亮路径。
  const plan = planned.isError ? undefined : planned.data
  const graph = candidates.isError ? undefined : candidates.data
  const sampledAt =
    enabled && plan && graph && !members.isError && !agents.isError
      ? Math.max(planned.dataUpdatedAt, candidates.dataUpdatedAt)
      : null
  const pairs = useMemo(
    () =>
      pairConnections(
        members.data ?? [],
        plan ?? GetNetworkTopologyResponse.create(),
        graph ?? GetNetworkTopologyResponse.create(),
        links.data ?? [],
        sampledAt
      ),
    [members.data, plan, graph, links.data, sampledAt]
  )
  return {
    members,
    displayMembers,
    agents,
    links,
    planned,
    plan,
    candidates,
    pairs,
    error:
      members.error ||
      agents.error ||
      links.error ||
      planned.error ||
      candidates.error,
    refresh: () =>
      Promise.all(
        id && membersActive
          ? [
              members.refetch(),
              agents.refetch(),
              ...(active ? [links.refetch()] : []),
              ...(enabled ? [planned.refetch(), candidates.refetch()] : []),
            ]
          : []
      ),
  }
}
