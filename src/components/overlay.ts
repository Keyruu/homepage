import { historyStall, OVERLAY_CHANGE_EVENT, OVERLAY_CLASS, pushTownEntry } from "./game-ui";

const FOCUSABLE = "a[href], button:not([disabled]), [tabindex='0']";

// The three stalls share one lifecycle: dim the town, hide the keyhole, take
// the keyboard, hold focus inside and hand it back on close. Only the row navigation differs,
// so each stall passes that in as hooks.
export interface OverlayParts {
  root: HTMLElement;
  closeButton: HTMLElement;
  /** Document event that asks this overlay to open. */
  event: string;
}

export interface OverlayHooks {
  onOpen?: () => void;
  onClose?: () => void;
  /** Re-measures anything positioned from row geometry: the glove, the ember. */
  onLayout?: () => void;
  /** Row that takes focus on the first frame after opening. */
  focusTarget?: () => HTMLElement | undefined;
  /** Arrow and Enter handling while open; return true to consume the key. */
  onKeydown?: (event: KeyboardEvent) => boolean;
  onCloseHover?: () => void;
  onCloseLeave?: () => void;
}

export interface Overlay {
  setOpen: (open: boolean) => void;
}

export function mountOverlay(parts: OverlayParts, hooks: OverlayHooks): Overlay {
  const { root, closeButton, event } = parts;
  let previousFocus: Element | null = null;

  // hidden can also be "until-found", so only an explicit false counts as open.
  const isOpen = (): boolean => root.hidden === false;

  const hide = (): void => {
    if (!isOpen()) return;
    root.hidden = true;
    document.documentElement.classList.remove(OVERLAY_CLASS);
    document.dispatchEvent(new CustomEvent(OVERLAY_CHANGE_EVENT));
    hooks.onClose?.();
    if (previousFocus instanceof HTMLElement) previousFocus.focus();
  };

  const show = (): void => {
    if (isOpen()) return;
    previousFocus = document.activeElement;
    root.hidden = false;
    document.documentElement.classList.add(OVERLAY_CLASS);
    document.dispatchEvent(new CustomEvent(OVERLAY_CHANGE_EVENT));
    hooks.onOpen?.();
    // The click that opened the overlay still moves focus to the body, so the
    // first row takes focus on the next frame.
    requestAnimationFrame(() => {
      hooks.focusTarget?.()?.focus();
      hooks.onLayout?.();
    });
    // The scale-in moves the rows, so the glove and the ember are measured
    // again once the frame settles.
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.addEventListener("animationend", () => hooks.onLayout?.(), { once: true });
    }
  };

  // history.back() lands a moment later, so a double tap must not go back twice.
  let closing = false;

  const sync = (): void => {
    closing = false;
    if (historyStall() === event) show();
    else hide();
  };

  const setOpen = (open: boolean): void => {
    if (open === isOpen()) return;
    if (open) {
      pushTownEntry(event);
      show();
      return;
    }
    if (closing) return;
    closing = true;
    history.back();
  };

  // Tab wraps around inside the stall instead of reaching the page behind it.
  const trapTab = (keyEvent: KeyboardEvent): void => {
    const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.getClientRects().length > 0,
    );
    const first = stops[0];
    const last = stops.at(-1);
    if (last === undefined) return;
    const current = document.activeElement;
    const outside = !root.contains(current);
    if (keyEvent.shiftKey && (outside || current === first)) last.focus();
    else if (!keyEvent.shiftKey && (outside || current === last)) first.focus();
    else return;
    keyEvent.preventDefault();
  };

  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");

  closeButton.addEventListener("click", () => {
    setOpen(false);
  });
  closeButton.addEventListener("pointerenter", () => hooks.onCloseHover?.());
  closeButton.addEventListener("pointerleave", () => hooks.onCloseLeave?.());

  document.addEventListener(event, () => {
    setOpen(true);
  });

  document.addEventListener("keydown", (keyEvent) => {
    if (!isOpen()) return;
    if (keyEvent.key === "Escape") {
      setOpen(false);
      return;
    }
    if (keyEvent.key === "Tab") {
      trapTab(keyEvent);
      return;
    }
    if (hooks.onKeydown?.(keyEvent) === true) keyEvent.preventDefault();
  });

  window.addEventListener("popstate", sync);
  // Coming back from a letter, or reloading, reopens the stall that was open.
  // Queued so the stall's own script has finished setting up its hooks.
  queueMicrotask(sync);

  return { setOpen };
}
