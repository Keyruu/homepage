import { existsSync } from "node:fs";
import { join } from "node:path";
import { getCollection, type CollectionEntry } from "astro:content";

export type Release = CollectionEntry<"music">;

// Newest first: the order the music page and the record shop both show.
export const getReleases = async (): Promise<Release[]> =>
  (await getCollection("music")).toSorted(
    (a, b) => b.data.releaseDate.valueOf() - a.data.releaseDate.valueOf(),
  );

export interface Song {
  title: string;
  artists: string;
  audio: string;
}

// Songs play in Traverse Town once a file named after their content entry is in
// public/audio: cursed.mp3, or out-of-step-1.mp3 for an EP's first track. Both
// formats play in every browser.
const audioFile = (name: string): string | undefined =>
  ["mp3", "m4a"]
    .map((extension) => `/audio/${name}.${extension}`)
    .find((path) => existsSync(join(process.cwd(), "public", path)));

/** One entry per track of an EP or album; undefined where the file is missing. */
export const trackSongs = (release: Release): (Song | undefined)[] =>
  (release.data.tracks ?? []).map((title, index) => {
    const audio = audioFile(`${release.id}-${String(index + 1)}`);
    return audio === undefined ? undefined : { title, artists: release.data.artists, audio };
  });

/** What stands for the whole release: its own file, else its title track. */
export const releaseSong = (release: Release): Song | undefined => {
  const { title, artists } = release.data;
  const audio = audioFile(release.id);
  if (audio !== undefined) return { title, artists, audio };
  const tracks = trackSongs(release).filter((song) => song !== undefined);
  return tracks.find((song) => song.title === title) ?? tracks[0];
};
