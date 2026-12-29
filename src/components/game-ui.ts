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

/** Fires after a stall opens or closes, once OVERLAY_CLASS is up to date. */
export const OVERLAY_CHANGE_EVENT = "overlay-change";

export interface TownSong {
  audio: string;
  title: string;
  artists: string;
}

/** A song was picked in the record shop; detail is the TownSong to play. */
export const RECORD_EVENT = "record-selected";

/** The song now sounding changed; detail is a TownSong, or null for silence. */
export const PLAYING_EVENT = "song-playing";

/** Reads the song a button or row carries in its data attributes. */
export const songOf = (element: HTMLElement): TownSong | null => {
  const { audio, song, artists } = element.dataset;
  if (audio === undefined || audio === "") return null;
  return { audio, title: song ?? "", artists: artists ?? "" };
};

// The town and the stalls are history entries, so the browser's back button
// closes the stall, then leaves the town. The entry is the source of truth:
// opening pushes one, closing goes back, and popstate does the actual work.
interface TownEntry {
  town: true;
  /** Set while a stall is open in the town. */
  stall?: string;
}

const isTownEntry = (state: unknown): state is TownEntry =>
  typeof state === "object" && state !== null && "town" in state && state.town === true;

export const historyInTown = (): boolean => isTownEntry(history.state);

export const historyStall = (): string | undefined =>
  isTownEntry(history.state) ? history.state.stall : undefined;

export const pushTownEntry = (stall?: string): void => {
  const entry: TownEntry = stall === undefined ? { town: true } : { town: true, stall };
  history.pushState(entry, "");
};

export const inGameMode = (): boolean =>
  document.documentElement.classList.contains(GAME_MODE_CLASS);

export const overlayOpen = (): boolean =>
  document.documentElement.classList.contains(OVERLAY_CLASS);

export const openOverlay = (name: OverlayName): void => {
  document.dispatchEvent(new CustomEvent(OVERLAY_EVENT[name]));
};
