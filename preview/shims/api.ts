import { toast } from "./player";

export class HttpError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}
/** Vorschau: es gibt keinen Server. Aktionen werden angezeigt, aber nicht gespeichert. */
export async function api<T = unknown>(url: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  void url;
  const mutating = (opts.method ?? (opts.body || opts.form ? "POST" : "GET")) !== "GET";
  if (mutating) {
    toast("Vorschau: Aktionen werden hier nicht gespeichert. In der echten App wirkt dieser Knopf sofort.");
    return { ok: true } as T;
  }
  throw new HttpError(503, "In der Vorschau nicht verfügbar");
}
export const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (Math.random() * 16) >> (+c / 4)).toString(16));
