import type {
  SkillManagerAgent,
  SkillManagerProjectSkill,
  SkillManagerSkill,
} from "@t3tools/contracts";

export interface SkillCardData {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly description: string | null;
  readonly tags: readonly string[];
  readonly presetIds: readonly string[];
  readonly deployments: readonly SkillManagerProjectSkill[];
  readonly globalAgents: readonly string[];
  readonly globallyShared?: boolean;
  readonly globalShareOccupied?: boolean;
  readonly enabled: boolean;
  readonly path: string;
}

export function projectCards(
  skills: readonly SkillManagerProjectSkill[],
  library: readonly SkillManagerSkill[],
): SkillCardData[] {
  const groups = new Map<string, SkillCardData>();
  for (const skill of skills) {
    const key = skill.matchedSkillId ?? skill.path;
    const current = groups.get(key);
    const managed = library.find((candidate) => candidate.id === skill.matchedSkillId);
    groups.set(key, {
      key,
      id: skill.matchedSkillId,
      name: skill.name,
      description: skill.description ?? managed?.description ?? null,
      tags: managed?.tags ?? [],
      presetIds: managed?.presetIds ?? [],
      deployments: [...(current?.deployments ?? []), skill],
      globalAgents: [],
      enabled: (current?.enabled ?? false) || skill.enabled,
      path: skill.path,
    });
  }
  return [...groups.values()];
}

export function libraryCards(skills: readonly SkillManagerSkill[]): SkillCardData[] {
  return skills.map((skill) => ({
    key: skill.id,
    id: skill.id,
    name: skill.name,
    description: skill.description,
    tags: skill.tags,
    presetIds: skill.presetIds,
    deployments: [],
    globalAgents: skill.deployedTo,
    ...(skill.globallyShared ? { globallyShared: true } : {}),
    ...(skill.globalShareOccupied ? { globalShareOccupied: true } : {}),
    enabled: !!skill.globallyShared || skill.deployedTo.length > 0,
    path: skill.path,
  }));
}

export function filterCards(
  cards: readonly SkillCardData[],
  filters: { query: string; tag: string; preset: string; state: string; agent: string },
): readonly SkillCardData[] {
  const query = filters.query.trim().toLocaleLowerCase();
  return cards.flatMap((card) => {
    const matches = filters.agent
      ? card.deployments.filter((skill) => skill.agent === filters.agent)
      : card.deployments;
    const enabled = matches.length > 0 ? matches.some((skill) => skill.enabled) : card.enabled;
    const match =
      (!query ||
        [card.name, card.description ?? "", ...card.tags]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)) &&
      (!filters.tag || card.tags.includes(filters.tag)) &&
      (!filters.preset || card.presetIds.includes(filters.preset)) &&
      (!filters.agent || matches.length > 0) &&
      (filters.state === "all" ||
        (filters.state === "enabled" && enabled) ||
        (filters.state === "disabled" && !enabled) ||
        (filters.state === "local" && !card.id) ||
        (filters.state === "changed" &&
          matches.some((d) => d.matchedSkillId && d.syncStatus !== "in_sync")) ||
        (filters.state === "pending" &&
          matches.some((d) => d.enabled && d.syncStatus === "in_sync")));
    return match ? [{ ...card, deployments: matches, enabled }] : [];
  });
}

export function removableDeployments(
  card: SkillCardData,
  agents: readonly SkillManagerAgent[],
): readonly SkillManagerProjectSkill[] {
  return card.deployments.filter(
    (skill) =>
      skill.matchedSkillId !== null &&
      skill.syncStatus === "in_sync" &&
      card.deployments.filter((d) => d.agent === skill.agent).length === 1 &&
      agents.some(
        (a) => a.key === skill.agent && a.sharedBy.length === 1 && a.sharedBy[0] === a.key,
      ),
  );
}
