/** A random id. `crypto.randomUUID` exists only on https and localhost, and the web app is often
 *  opened over plain http on a home network; `getRandomValues` works there too. */
export function randomId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
