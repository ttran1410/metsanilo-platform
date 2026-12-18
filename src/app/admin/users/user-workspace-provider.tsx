"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import type { UserRoleFilter } from "./list/user-query-toolbar";
import { parseUsersUrlState, serializeUsersUrlState } from "./url-state";

type UserWorkspaceContextValue = {
  selectedId: string;
  setSelectedId: (id: string) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  roleFilter: UserRoleFilter;
  setRoleFilter: (role: UserRoleFilter) => void;
  viewMode: "split" | "table";
  setViewMode: (mode: "split" | "table") => void;
  mobileView: "list" | "detail";
  setMobileView: (view: "list" | "detail") => void;
  setCurrentPage: (page: number) => void;
  setPageSize: (size: number) => void;
};

const UserWorkspaceContext = createContext<UserWorkspaceContextValue | null>(null);

export function UserWorkspaceProvider({
  initialSelectedId,
  children,
}: {
  initialSelectedId: string;
  children: ReactNode;
}) {
  const searchParams = useSearchParams();
  const state = parseUsersUrlState(searchParams, initialSelectedId);
  function updateQuery(update: Partial<typeof state>) {
    const current = new URLSearchParams(window.location.search);
    const next = serializeUsersUrlState(current, { ...parseUsersUrlState(current, initialSelectedId), ...update });
    // Pass null: Next skips syncing useSearchParams when the state already carries its internal marker.
    window.history.replaceState(null, "", `${window.location.pathname}?${next}`);
  }
  const [viewMode, setViewMode] = useState<"split" | "table">("split");
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");

  return (
    <UserWorkspaceContext.Provider value={{
      selectedId: state.selectedId, setSelectedId: (selectedId) => updateQuery({ selectedId }),
      searchQuery: state.searchQuery, setSearchQuery: (searchQuery) => updateQuery({ searchQuery, page: 1 }),
      roleFilter: state.roleFilter, setRoleFilter: (roleFilter) => updateQuery({ roleFilter, page: 1 }),
      setCurrentPage: (page) => updateQuery({ page }),
      setPageSize: (pageSize) => updateQuery({ pageSize, page: 1 }),
      viewMode, setViewMode, mobileView, setMobileView,
    }}>
      {children}
    </UserWorkspaceContext.Provider>
  );
}

export function useUserWorkspace() {
  const context = useContext(UserWorkspaceContext);
  if (!context) throw new Error("useUserWorkspace must be used within UserWorkspaceProvider");
  return context;
}
