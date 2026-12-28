"use client";
/* One useTeamChat() instance for the whole app: AppShell creates it (topbar badge,
   bell alerts) and the /chat page reads the same one through this context. */
import { createContext, useContext } from "react";
import type { TeamChatApi } from "@/hooks/use-team-chat";

const Ctx = createContext<TeamChatApi | null>(null);
export const TeamChatProvider = Ctx.Provider;
export function useTeamChatContext(): TeamChatApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTeamChatContext must be used inside AppShell");
  return v;
}
