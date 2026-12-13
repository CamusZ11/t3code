import { createFileRoute, redirect } from "@tanstack/react-router";
import { CredentialsPage } from "../components/credentials/CredentialsPage";

export const Route = createFileRoute("/_chat/credentials")({
  beforeLoad: () => {
    if (window.top !== window || !window.desktopBridge?.infraCredentials) {
      throw redirect({ to: "/", replace: true });
    }
  },
  component: CredentialsRoute,
});

function CredentialsRoute() {
  const bridge = window.top === window && window.desktopBridge?.infraCredentials;
  return bridge ? <CredentialsPage bridge={bridge} /> : null;
}
