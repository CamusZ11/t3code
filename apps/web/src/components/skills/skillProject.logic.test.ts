import { expect, it } from "vite-plus/test";
import { matchingSkillProjects } from "./skillProject.logic";

const device = { environmentId: "pc", platform: "windows" as const, machine: "PC" };
const project = {
  environmentId: "pc",
  id: "first",
  title: "Reports",
  workspaceRoot: "F:\\财务AI武器库",
};

it("matches Windows folder references on the selected device without relying on titles", () => {
  const projects = [
    project,
    { ...project, environmentId: "remote" },
    { ...project, id: "another", workspaceRoot: "D:/财务AI武器库" },
  ];
  for (const root of [
    '"f:/财务ai武器库/"',
    "'F:\\财务AI武器库\\'",
    "\\\\?\\F:\\财务AI武器库",
    "/F:/财务AI武器库",
    "F:\\财务AI武器库//",
  ]) {
    expect(matchingSkillProjects(projects, device, root)).toEqual([project]);
  }
  expect(matchingSkillProjects(projects, device, "C:/Reports")).toEqual([]);
  expect(matchingSkillProjects(projects, device, "F:/财务AI武器库/child")).toEqual([]);
});

it("deduplicates references but keeps distinct project IDs for explicit disambiguation", () => {
  const second = { ...project, id: "second" };
  const projects = [project, { ...project }, second];
  expect(matchingSkillProjects(projects, device, project.workspaceRoot)).toEqual([project, second]);
  expect(
    matchingSkillProjects(projects, { ...device, projectId: "second" }, project.workspaceRoot),
  ).toEqual([second]);
  expect(
    matchingSkillProjects(projects, { ...device, projectId: "unknown" }, project.workspaceRoot),
  ).toEqual([]);
  expect(
    matchingSkillProjects(
      [{ ...project, workspaceRoot: "/Users/Reports" }],
      { ...device, platform: "darwin" },
      "/Users/reports",
    ),
  ).toEqual([]);
});
