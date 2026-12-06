export interface Session {
	userId: string;
	cart: string[];
}

const TTL_MS = 30 * 60 * 1000;
const store = new Map<string, { session: Session; expiresAt: number }>();

export function getSession(id: string, now = Date.now()): Session | undefined {
	const entry = store.get(id);
	if (!entry || entry.expiresAt <= now) return undefined;
	entry.expiresAt = now + TTL_MS;
	return entry.session;
}

export function setSession(id: string, session: Session, now = Date.now()): void {
	store.set(id, { session, expiresAt: now + TTL_MS });
}

export function deleteSession(id: string): void {
	store.delete(id);
}
