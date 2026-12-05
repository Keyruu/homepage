import { getCollection, type CollectionEntry } from "astro:content";

export type Release = CollectionEntry<"music">;

// Newest first: the order the music page and the record shop both show.
export const getReleases = async (): Promise<Release[]> =>
  (await getCollection("music")).toSorted(
    (a, b) => b.data.releaseDate.valueOf() - a.data.releaseDate.valueOf(),
  );

// A release's one outbound link: whichever store it happens to be on.
export const releaseLink = (release: Release): string | undefined =>
  release.data.spotify ?? release.data.appleMusic ?? release.data.youtube;
