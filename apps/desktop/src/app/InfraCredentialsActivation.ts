// Native keyboard activation dispatches a trusted click too. Keep the grant in the
// isolated preload world and consume it only during that button's event dispatch.
export function createCredentialActivation() {
  type Click = Pick<Event, "isTrusted" | "eventPhase">;
  let grant: { event: Click; action: string; id: string; field: string } | undefined;
  return {
    capture(event: Click, target: DOMStringMap | undefined) {
      grant = undefined;
      if (!event.isTrusted || !target) return;
      const { credentialAction: action, credentialId: id, credentialField: field } = target;
      if ((action !== "reveal" && action !== "copy") || !id || !field) return;
      grant = { event, action, id, field };
    },
    consume(action: "reveal" | "copy", input: unknown) {
      const current = grant;
      grant = undefined;
      return (
        !!current &&
        current.event.eventPhase !== 0 &&
        current.action === action &&
        typeof input === "object" &&
        input !== null &&
        "id" in input &&
        input.id === current.id &&
        "field" in input &&
        input.field === current.field
      );
    },
  };
}
