import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { APIRoute, GetStaticPaths } from "astro";
import sharp from "sharp";
import { getReleases } from "../../../releases";

// The record shop's row icons are 20px, so they get their own small file
// instead of the full cover: 60px covers a 3x screen.
const SIZE = 60;

export const getStaticPaths = (async () =>
  (await getReleases()).flatMap(({ data }) => {
    // Only covers in public/covers get a thumbnail; the shop uses others as is.
    const name = /^\/covers\/([^/]+)\.\w+$/.exec(data.cover)?.[1];
    return name === undefined ? [] : [{ params: { name }, props: { cover: data.cover } }];
  })) satisfies GetStaticPaths;

export const GET: APIRoute<{ cover: string }> = async ({ props }) => {
  const source = await readFile(join(process.cwd(), "public", props.cover));
  const thumb = await sharp(source).resize(SIZE, SIZE, { fit: "cover" }).webp().toBuffer();
  return new Response(new Uint8Array(thumb), { headers: { "Content-Type": "image/webp" } });
};
