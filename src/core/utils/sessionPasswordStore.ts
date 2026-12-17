/**
 * Strictly in-memory session password store.
 * Passwords live only in JavaScript RAM for the current tab lifetime,
 * are never written to localStorage/sessionStorage/OPFS, and vanish on tab close or Panic Clear.
 */
const sessionPasswords = new Map<string, string>();

export function rememberSessionPassword(docKey: string, password: string): void {
  if (docKey.length === 0 || password.length === 0) return;
  sessionPasswords.set(docKey, password);
}

export function getSessionPassword(docKey: string): string | undefined {
  return sessionPasswords.get(docKey);
}

export function hasSessionPassword(docKey: string): boolean {
  return sessionPasswords.has(docKey);
}

export function forgetSessionPassword(docKey: string): void {
  sessionPasswords.delete(docKey);
}

export function clearAllSessionPasswords(): void {
  sessionPasswords.clear();
}
