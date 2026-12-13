import { UserButton, useAuth } from "@clerk/react";
import { T, useGT, useMessages } from "gt-react";
import { CircleUserRoundIcon, LogInIcon, LogOutIcon, RotateCwIcon } from "lucide-react";

import {
  isDevDesktopAuthAvailable,
  signOutDevDesktop,
  useDevDesktopAuth,
} from "../../cloud/devDesktopAuth";
import { useT3ConnectAuth } from "../../cloud/useT3ConnectAuth";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { retryClerkLoad, useClerkLoadFailed } from "./clerkLoadFailure";
import { T3_CONNECT_ACCOUNT_PAGES } from "./T3ConnectAccountPages";
import { reportDesktopAuthError, useT3ConnectAuthPrompt } from "./useT3ConnectAuthPrompt";

export function T3ConnectSidebarSignIn() {
  if (!hasCloudPublicConfig()) return null;

  return <ConfiguredT3ConnectSidebarSignIn />;
}

export function T3ConnectSidebarAvatar() {
  if (!hasCloudPublicConfig()) return null;

  return isDevDesktopAuthAvailable() ? (
    <DesktopAccountMenu />
  ) : (
    <ConfiguredT3ConnectSidebarAvatar />
  );
}

function DesktopAccountMenu() {
  const { userId, displayName, pending } = useDevDesktopAuth();
  if (!userId) return null;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Menu>
          <MenuTrigger render={<SidebarMenuButton />}>
            <CircleUserRoundIcon />
            <span className="truncate">{displayName || "T3 Connect"}</span>
          </MenuTrigger>
          <MenuPopup side="top" align="start">
            <MenuItem
              disabled={pending}
              onClick={() => void signOutDevDesktop().catch(reportDesktopAuthError)}
            >
              <LogOutIcon />
              <T>Sign out</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function ConfiguredT3ConnectSidebarAvatar() {
  const { isLoaded, isSignedIn } = useAuth();
  const m = useMessages();

  if (!isLoaded || !isSignedIn) return null;

  return (
    <UserButton
      appearance={{
        elements: {
          avatarBox: "size-7",
          // Clerk's unlayered trigger reset (padding, radius, background) beats layered utilities.
          userButtonTrigger: "mb-1! rounded-lg! p-1! hover:bg-sidebar-row-hover!",
        },
      }}
    >
      {T3_CONNECT_ACCOUNT_PAGES.map((page) => (
        <UserButton.UserProfilePage
          key={page.url}
          label={m(page.label)}
          labelIcon={page.icon}
          url={page.url}
        >
          {page.content}
        </UserButton.UserProfilePage>
      ))}
    </UserButton>
  );
}

function ConfiguredT3ConnectSidebarSignIn() {
  const { isLoaded, isSignedIn } = useT3ConnectAuth();
  const { pending } = useDevDesktopAuth();
  const gt = useGT();
  const loadFailed = useClerkLoadFailed();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();

  if (loadFailed) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton onClick={retryClerkLoad}>
            <RotateCwIcon />
            <span>
              <T>Retry T3 Connect</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }
  if (!isLoaded || isSignedIn) return null;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={openAuthPrompt} disabled={pending}>
          <LogInIcon />
          <span>{pending ? gt`Signing in...` : <T>Sign in to T3 Connect</T>}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
