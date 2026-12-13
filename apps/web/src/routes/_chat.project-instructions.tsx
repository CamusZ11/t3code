import { createFileRoute } from "@tanstack/react-router";
import { ProjectInstructionsPage } from "../components/projectInstructions/ProjectInstructionsPage";
import { projectToolsRef, projectToolsSearch } from "../projectToolsRoute";

export const Route = createFileRoute("/_chat/project-instructions")({
  validateSearch: projectToolsSearch,
  component: ProjectInstructionsRoute,
});

function ProjectInstructionsRoute() {
  const projectRef = projectToolsRef(Route.useSearch());
  return <ProjectInstructionsPage key={JSON.stringify(projectRef)} projectRef={projectRef} />;
}
