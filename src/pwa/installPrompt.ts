/** Chrome and Edge say once, early, that the app can be installed. The event is kept until it is needed. */
interface InstallEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

export type InstallWay = 'prompt' | 'iphone' | 'none';

let waiting: InstallEvent | null = null;
const listeners = new Set<() => void>();
const tell = (): void => { for (const l of listeners) l(); };

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); waiting = e as InstallEvent; tell(); });
  window.addEventListener('appinstalled', () => { waiting = null; tell(); });
}

const isInstalled = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { readonly standalone?: boolean }).standalone === true;

/** iPhones and iPads have no install event; people add the page to the Home Screen themselves. */
const isIphoneOrIpad = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

export function installWay(): InstallWay {
  if (typeof window === 'undefined' || isInstalled()) return 'none';
  if (waiting !== null) return 'prompt';
  return isIphoneOrIpad() ? 'iphone' : 'none';
}

export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function askToInstall(): Promise<void> {
  const event = waiting;
  if (event === null) return;
  waiting = null;
  await event.prompt();
  await event.userChoice;
  tell();
}
