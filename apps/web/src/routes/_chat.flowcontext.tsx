import { createFileRoute } from "@tanstack/react-router";
import { FlowCalendarPage } from "../components/flowcontext/FlowCalendarPage";
export const Route = createFileRoute("/_chat/flowcontext")({ component: FlowCalendarPage });
