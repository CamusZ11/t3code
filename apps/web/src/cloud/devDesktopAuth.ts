import { useSyncExternalStore } from "react";

const bridge = () =>
  typeof window === "undefined" ? undefined : window.desktopBridge?.connectOAuth;

export const isDevDesktopAuthAvailable = () => Boolean(bridge());

interface AuthSnapshot {
  readonly isLoaded: boolean;
  readonly userId: string | null;
  readonly displayName: string | null;
  readonly pending: boolean;
  readonly restoreFailed: boolean;
}

const initial: AuthSnapshot = {
  isLoaded: false,
  userId: null,
  displayName: null,
  pending: false,
  restoreFailed: false,
};
let snapshot = initial;
let revision = 0;
let restore: Promise<void> | undefined;
const listeners = new Set<() => void>();

function publish(next: AuthSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDevDesktopAuth() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => initial,
  );
}

type Account = { readonly accountId: string; readonly displayName: string };

function setAccount(account: Account | null) {
  publish({
    isLoaded: true,
    userId: account?.accountId ?? null,
    displayName: account?.displayName ?? null,
    pending: false,
    restoreFailed: false,
  });
}

function restoreAccount() {
  const api = bridge();
  if (!api || restore || snapshot.pending) return;
  const current = revision;
  restore = api
    .getAccount()
    .then((account) => {
      if (current === revision) setAccount(account);
    })
    .catch(() => {
      // A failed keychain read cannot confirm sign-out or authorize removing saved environments.
      if (current === revision && !snapshot.isLoaded) publish({ ...snapshot, restoreFailed: true });
    })
    .finally(() => {
      restore = undefined;
    });
}

async function changeAccount(action: "signIn" | "signOut") {
  const api = bridge();
  if (!api || snapshot.pending) return;
  revision++;
  publish({ ...snapshot, pending: true });
  try {
    if (action === "signIn") setAccount(await api.signIn());
    else {
      await api.signOut();
      setAccount(null);
    }
  } finally {
    if (snapshot.pending) {
      publish({ ...snapshot, pending: false });
      restoreAccount();
    }
  }
}

export const signInDevDesktop = () => changeAccount("signIn");
export const signOutDevDesktop = () => changeAccount("signOut");

export async function getDevDesktopToken(
  expectedAccount = snapshot.userId,
): Promise<string | null> {
  if (!expectedAccount || expectedAccount !== snapshot.userId) return null;
  const current = revision;
  const token = await bridge()?.readAccessToken(expectedAccount);
  if (current !== revision || expectedAccount !== snapshot.userId) return null;
  if (!token) restoreAccount();
  return token ?? null;
}

export const devDesktopAccountSource = {
  addListener(
    listener: (resources: { client: { id: string }; user: { id: string } | null }) => void,
  ) {
    const emit = () => {
      if (snapshot.isLoaded) {
        listener({
          client: { id: "desktop-oauth" },
          user: snapshot.userId ? { id: snapshot.userId } : null,
        });
      }
    };
    const detach = subscribe(emit);
    emit();
    restoreAccount();
    window.addEventListener("focus", restoreAccount);
    return () => {
      detach();
      window.removeEventListener("focus", restoreAccount);
    };
  },
};
