import { createFileRoute } from "@tanstack/react-router";
import { SkillManagerPage } from "../components/skills/SkillManagerPage";
import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { projectToolsRef, projectToolsSearch } from "../projectToolsRoute";

export const Route = createFileRoute("/_chat/skills")({
  validateSearch: projectToolsSearch,
  component: SkillsRoute,
});

function SkillsRoute() {
  const back = useNavigateToMainApp();
  const search = Route.useSearch();
  return (
    <SkillManagerPage
      initialEnvironmentId={search.environmentId}
      projectRef={projectToolsRef(search) ?? undefined}
      onClose={() => void back()}
    />
  );
}
