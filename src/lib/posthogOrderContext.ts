const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function sanitizePostHogOrderContext(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const { distinctId, sessionId } = value as Record<string, unknown>;
  if (typeof distinctId !== "string" || !UUID.test(distinctId)) return null;
  if (typeof sessionId !== "string" || !SESSION_UUID.test(sessionId)) return null;
  return { distinctId, sessionId };
}

export type PostHogOrderContext = NonNullable<ReturnType<typeof sanitizePostHogOrderContext>>;
