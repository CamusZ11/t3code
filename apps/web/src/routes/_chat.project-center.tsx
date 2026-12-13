import { createFileRoute } from "@tanstack/react-router";
import { ProjectCenterPage } from "../components/projectCenter/ProjectCenterPage";

export const Route = createFileRoute("/_chat/project-center")({
  component: ProjectCenterPage,
});
