import { OVERLAY_CLASS } from "./game-ui";

// The three stalls share one lifecycle: dim the town, hide the keyhole, take
// the keyboard and hand focus back on close. Only the row navigation differs,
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

  const setOpen = (open: boolean): void => {
    if (open === isOpen()) return;
    document.documentElement.classList.toggle(OVERLAY_CLASS, open);
    if (!open) {
      root.hidden = true;
      hooks.onClose?.();
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
      return;
    }
    previousFocus = document.activeElement;
    root.hidden = false;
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
    if (hooks.onKeydown?.(keyEvent) === true) keyEvent.preventDefault();
  });

  return { setOpen };
}
