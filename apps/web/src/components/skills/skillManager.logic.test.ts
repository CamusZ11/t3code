import { describe, expect, it } from "vite-plus/test";
import { filterCards, projectCards, removableDeployments } from "./skillManager.logic";
import type { SkillManagerProjectSkill, SkillManagerSkill } from "@t3tools/contracts";

const agents = [
  {
    key: "codex",
    name: "Codex",
    installed: true,
    enabled: true,
    skillsDir: "/one/.codex/skills",
    sharedBy: ["codex"],
  },
];
const managed: SkillManagerSkill = {
  id: "library-1",
  name: "report",
  description: "Report",
  path: "/library/report",
  enabled: true,
  tags: ["finance"],
  presetIds: ["monthly"],
  deployedTo: [],
};
const projectSkill = (patch: Partial<SkillManagerProjectSkill>): SkillManagerProjectSkill => ({
  name: "report",
  description: null,
  path: "/one/.codex/skills/report",
  relativePath: "report",
  agent: "codex",
  enabled: true,
  syncStatus: "in_sync",
  matchedSkillId: "library-1",
  ...patch,
});

describe("project skill cards", () => {
  it("keeps unrelated same-name project skills separate and groups the same library identity", () => {
    const cards = projectCards(
      [
        projectSkill({}),
        projectSkill({ path: "/one/.claude/skills/report", agent: "claude", enabled: false }),
        projectSkill({
          path: "/one/custom/report",
          matchedSkillId: null,
          syncStatus: "project_only",
        }),
      ],
      [managed],
    );
    expect(cards).toHaveLength(2);
    expect(cards[0]?.deployments).toHaveLength(2);
    expect(cards[0]?.tags).toEqual(["finance"]);
    expect(removableDeployments(cards[1]!, agents)).toEqual([]);
    expect(
      filterCards(cards, { query: "", tag: "", preset: "", state: "disabled", agent: "claude" }),
    ).toHaveLength(1);
    expect(
      filterCards(cards, { query: "", tag: "finance", preset: "monthly", state: "all", agent: "" }),
    ).toHaveLength(1);
  });
  it("keeps writes scoped to the selected agent and blocks ambiguous and shared copies", () => {
    const cards = projectCards(
      [projectSkill({}), projectSkill({ agent: "claude", enabled: false })],
      [managed],
    );
    const [filtered] = filterCards(cards, {
      query: "",
      tag: "",
      preset: "",
      state: "disabled",
      agent: "claude",
    });
    expect(filtered?.enabled).toBe(false);
    expect(filtered?.deployments.map((d) => d.agent)).toEqual(["claude"]);
    expect(removableDeployments(cards[0]!, agents)).toHaveLength(1);
    expect(
      removableDeployments(cards[0]!, [{ ...agents[0]!, sharedBy: ["codex", "other"] }]),
    ).toEqual([]);
    expect(
      removableDeployments(
        projectCards([projectSkill({}), projectSkill({})], [managed])[0]!,
        agents,
      ),
    ).toEqual([]);
  });
  it("does not offer modified or project-only copies for removal", () => {
    const cards = projectCards(
      [
        projectSkill({ syncStatus: "diverged" }),
        projectSkill({ matchedSkillId: null, path: "/only/report", syncStatus: "project_only" }),
      ],
      [managed],
    );
    expect(cards.flatMap((card) => removableDeployments(card, agents))).toEqual([]);
  });
});
