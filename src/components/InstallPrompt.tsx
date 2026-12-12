import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { isIosSafari, isStandalone } from "@/lib/pwa";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "badgester-install-dismissed-at";
const DISMISS_DAYS = 14;

function recentlyDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    return Number.isFinite(at) && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

/**
 * PWA install prompt: native prompt where the browser offers one,
 * Add-to-Home-Screen instructions on iOS Safari. Dismissal is
 * remembered for two weeks; never shown when already installed.
 */
export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (isStandalone() || recentlyDismissed()) return;
    setDismissed(false);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    if (isIosSafari()) setShowIosHint(true);
    const onInstalled = () => {
      setDeferred(null);
      setShowIosHint(false);
    };
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (dismissed || (!deferred && !showIosHint)) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    setDismissed(true);
  };

  return (
    <section
      aria-label="Install Badgester"
      className="mx-auto mt-4 flex max-w-6xl items-start gap-3 rounded-2xl border border-primary/35 bg-primary/10 px-4 py-3 text-foreground"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
        <Download className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Install Badgester on this device</p>
        <p className="mt-0.5 text-sm leading-5 text-muted-foreground">
          {deferred
            ? "One tap to your home screen — streaks, quests, and your shortlist, thumb-first."
            : "Tap Share, then “Add to Home Screen” for the full-screen app."}
        </p>
        {deferred ? (
          <button
            type="button"
            className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              void (async () => {
                await deferred.prompt();
                const choice = await deferred.userChoice.catch(() => null);
                setDeferred(null);
                if (choice?.outcome !== "accepted") dismiss();
              })();
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" /> Install app
          </button>
        ) : (
          <p className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Share className="h-4 w-4" aria-hidden="true" /> Share → Add to Home Screen
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install prompt"
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </section>
  );
}
