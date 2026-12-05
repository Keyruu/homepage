// The town and the stall overlays meet here: the town fires an overlay's event,
// the overlay listens for it, and one class on <html> says a stall is covering
// the town so the keyboard and the keyhole know to stay out of the way.
export const GAME_MODE_EVENT = "game-mode";
export const GAME_MODE_CLASS = "game-mode";
export const OVERLAY_CLASS = "overlay-open";

export const OVERLAY_EVENT = {
  shop: "record-shop",
  equipment: "equipment-menu",
  letters: "letterbox",
} as const;

export type OverlayName = keyof typeof OVERLAY_EVENT;

export const inGameMode = (): boolean =>
  document.documentElement.classList.contains(GAME_MODE_CLASS);

export const overlayOpen = (): boolean =>
  document.documentElement.classList.contains(OVERLAY_CLASS);

export const openOverlay = (name: OverlayName): void => {
  document.dispatchEvent(new CustomEvent(OVERLAY_EVENT[name]));
};
