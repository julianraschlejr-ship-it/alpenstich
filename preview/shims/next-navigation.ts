import { useSyncExternalStore } from "react";
import { getState, getVersion, setView, subscribe, currentSnapshot } from "./player";
import { pathOf, viewOf } from "./routes";

export function usePathname() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return pathOf(getState().view, currentSnapshot()?.project.id ?? "x");
}
export function useRouter() {
  return {
    push: (href: string) => setView(href.startsWith("/p/") ? viewOf(href) : "zentrale"),
    replace: (href: string) => setView(href.startsWith("/p/") ? viewOf(href) : "zentrale"),
    back: () => history.back(),
    refresh: () => {},
  };
}
export function useParams() {
  return { pid: currentSnapshot()?.project.id ?? "x" };
}
