import {
  historyStall,
  inGameMode,
  OVERLAY_CHANGE_EVENT,
  OVERLAY_EVENT,
  PLAYING_EVENT,
  RECORD_EVENT,
  songOf,
  type TownSong,
  type OverlayName,
} from "./game-ui";

// The record shop's music, heard from wherever the visitor stands: muffled and
// off to the shop's side in the street, clear once inside.
interface Spot {
  gain: number;
  /** Low-pass cutoff in Hz: a shut door takes the treble away. */
  cutoff: number;
  /** -1 is left, where the shop stands, 1 is right. */
  pan: number;
}

const INSIDE: Spot = { gain: 0.7, cutoff: 20_000, pan: 0 };
const OTHER_STALL: Spot = { gain: 0.08, cutoff: 450, pan: -0.4 };
const STREET: Spot = { gain: 0.22, cutoff: 900, pan: -0.45 };
// The narrow camera stands in front of one sign, so distance is audible.
const FACING: Record<OverlayName, Spot> = {
  shop: { gain: 0.34, cutoff: 1400, pan: 0 },
  equipment: { gain: 0.18, cutoff: 800, pan: -0.5 },
  letters: { gain: 0.11, cutoff: 600, pan: -0.75 },
};

const GLIDE = 0.25;
const FADE_MS = 300;
const STORAGE_KEY = "town-music";

export interface TownMusic {
  /** Call when the town is entered or left. */
  sync: () => void;
  /** The sign the narrow camera faces, or null when all are in view. */
  face: (name: OverlayName | null) => void;
}

interface Player {
  context: AudioContext;
  audio: HTMLAudioElement;
  gain: GainNode;
  filter: BiquadFilterNode;
  panner: StereoPannerNode;
}

const buildPlayer = (src: string): Player => {
  const context = new AudioContext();
  const audio = new Audio(src);
  audio.loop = true;
  const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: STREET.cutoff });
  const panner = new StereoPannerNode(context);
  const gain = new GainNode(context, { gain: 0 });
  context
    .createMediaElementSource(audio)
    .connect(filter)
    .connect(panner)
    .connect(gain)
    .connect(context.destination);
  return { context, audio, gain, filter, panner };
};

export function mountTownMusic(button: HTMLButtonElement): TownMusic {
  let player: Player | null = null;
  let record: TownSong | null = songOf(button);
  let facing: OverlayName | null = null;
  let on = localStorage.getItem(STORAGE_KEY) === "on";
  let fade = 0;
  let swap = 0;
  // Picking a song in the shop plays it there even with the street's music off.
  let previewing = false;

  const announce = (song: TownSong | null): void => {
    document.dispatchEvent(new CustomEvent(PLAYING_EVENT, { detail: song }));
  };

  const glide = (param: AudioParam, value: number, now: number): void => {
    param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, GLIDE);
  };

  const spot = (): Spot => {
    const stall = historyStall();
    if (stall === OVERLAY_EVENT.shop) return INSIDE;
    if (stall !== undefined) return OTHER_STALL;
    return facing === null ? STREET : FACING[facing];
  };

  const sync = (): void => {
    button.setAttribute("aria-pressed", String(on));
    const playing = (on || previewing) && inGameMode() && !document.hidden;
    if (!playing) {
      if (player === null) return;
      const { audio, context, gain } = player;
      glide(gain.gain, 0, context.currentTime);
      window.clearTimeout(fade);
      fade = window.setTimeout(() => {
        audio.pause();
      }, FADE_MS * 3);
      return;
    }

    window.clearTimeout(fade);
    if (record === null) return;
    if (player === null) {
      player = buildPlayer(record.audio);
      // Announced by the element itself, so a refused play() shows nothing.
      player.audio.addEventListener("playing", () => {
        announce(record);
      });
      player.audio.addEventListener("pause", () => {
        announce(null);
      });
    }
    const { audio, context, gain, filter, panner } = player;
    const { gain: level, cutoff, pan } = spot();
    glide(gain.gain, level, context.currentTime);
    glide(filter.frequency, cutoff, context.currentTime);
    glide(panner.pan, pan, context.currentTime);
    // After a reload there has been no click yet, so the browser refuses; the
    // next press in the town tries again.
    void context.resume().catch(() => undefined);
    if (audio.paused) void audio.play().catch(() => undefined);
  };

  const changeRecord = (song: TownSong): void => {
    const same = song.audio === record?.audio;
    record = song;
    if (player === null || same) {
      sync();
      return;
    }
    const { audio, context, gain } = player;
    gain.gain.cancelScheduledValues(context.currentTime);
    gain.gain.setTargetAtTime(0, context.currentTime, FADE_MS / 4000);
    window.clearTimeout(swap);
    swap = window.setTimeout(() => {
      audio.src = song.audio;
      sync();
    }, FADE_MS);
  };

  button.addEventListener("click", () => {
    on = !on;
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
    sync();
  });

  // Plays within the click's own event: some browsers refuse later.
  document.addEventListener(RECORD_EVENT, (event) => {
    previewing = true;
    changeRecord((event as CustomEvent<TownSong>).detail);
  });

  document.addEventListener(OVERLAY_CHANGE_EVENT, () => {
    previewing = false;
    sync();
  });
  document.addEventListener("visibilitychange", sync);
  document.addEventListener("pointerup", () => {
    if ((on || previewing) && player?.audio.paused === true) sync();
  });
  sync();

  return {
    sync,
    face: (name) => {
      facing = name;
      sync();
    },
  };
}
