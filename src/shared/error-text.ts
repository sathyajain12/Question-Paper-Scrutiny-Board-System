/**
 * The readable message in an error body. Most routes send a string, but a
 * request that fails form validation gets the validator's own reply — a
 * ZodError object whose `message` is a JSON list of issues — which shown
 * as-is reads "[object Object]". Take the first issue's message instead.
 */
export function errorText(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  if (!error || typeof error !== 'object') return undefined;
  const e = error as { message?: unknown; issues?: { message?: unknown }[] };
  const first = (issues: unknown): string | undefined =>
    Array.isArray(issues) && typeof issues[0]?.message === 'string' ? issues[0].message : undefined;
  if (first(e.issues)) return first(e.issues);
  if (typeof e.message === 'string') {
    try {
      return first(JSON.parse(e.message)) ?? e.message;
    } catch {
      return e.message;
    }
  }
  return undefined;
}
