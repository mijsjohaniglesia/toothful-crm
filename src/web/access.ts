import { createContext, useContext } from "react";
import { can, type Area, type Role } from "../shared/roles";

/** Role of the person who is logged in. The server enforces access; this only hides what they cannot open. */
export const RoleContext = createContext<Role>("secretary");

export function useCan(): (area: Area) => boolean {
  const role = useContext(RoleContext);
  return (area) => can(role, area);
}
