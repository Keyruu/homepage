# keyruu.de

My personal homepage: blog, music, projects, the tech I use, and a small 3D town hiding behind a keyhole. Built with [Astro](https://astro.build) and live at [keyruu.de](https://keyruu.de).

## Traverse Town

Turn the key on the front page and you end up in a low-res night street inspired by Kingdom Hearts. Its three signs open the site's content:

| Sign  | Opens                                                       |
| :---- | :---------------------------------------------------------- |
| Music | A record shop. Click a song to hear a clip of it.           |
| Tech  | An equipment menu with the languages, tools and gear I use. |
| Blog  | A postbox full of letters, one per post.                    |

It works with a mouse, with touch (swipe between the signs when the phone is upright) and with the keyboard: arrow keys to choose, Enter to open, Escape to leave. three.js and the town model only load once you enter, and everything in there also has a normal page.

Most of the code is in `src/components`:

- `town-scene.ts`: the three.js scene, camera and signs
- `town-music.ts`: the music, muffled in the street and clear inside the shop
- `overlay.ts` and `game-ui.ts`: what the three stalls share, including the back button
- `RecordShop.astro`, `EquipmentMenu.astro` and `Letterbox.astro`: the stalls

## Development

You need Node 24 and pnpm 11, or Nix: `nix develop` gives you both.

```sh
pnpm install
pnpm dev
```

| Command        | What it does                                |
| :------------- | :------------------------------------------ |
| `pnpm dev`     | Dev server at `localhost:4321`              |
| `pnpm build`   | Production build in `dist/`                 |
| `pnpm preview` | Serves that build locally                   |
| `pnpm check`   | Formatting, lint and types                  |
| `pnpm format`  | Formats `src/` with Prettier                |
| `nix build`    | Checks and builds the site as a Nix package |

## Adding content

Everything lives in `src/content` as Markdown. The fields are defined in `src/content.config.ts`.

- **Blog post:** a file in `blog/`. It stays unpublished until it has a `pubDate`, or while `draft: true` is set. Preview images are generated during the build.
- **Release:** a file in `music/` and its cover in `public/covers/`.
- **Song clip:** an `.mp3` or `.m4a` in `public/audio/`, named after the release's file. `cursed.md` plays `cursed.mp3`. The tracks of an EP are numbered: `out-of-step-1.mp3`, `out-of-step-2.mp3` and so on.
- **Project:** a file in `projects/` with its GitHub `url` and an `order`. `nix run .#update-projects` fills in the rest from GitHub.
- **Tech:** a file in `tech/`. The categories are in `src/tech-categories.ts`.

## Updating dependencies

After any change to `pnpm-lock.yaml`, the `hash` in `nix/package.nix` has to change too. Replace it with an empty string, run `nix build`, and copy the hash from the error message.

pnpm only installs packages that are at least 7 days old (`minimumReleaseAge` in `pnpm-workspace.yaml`).

## Credits

- The base styles come from [Bear Blog](https://github.com/HermanMartinus/bearblog/).
- Traverse Town and Kingdom Hearts belong to Square Enix and Disney. This is a fan tribute and not affiliated with either.

## License

Copyright © Lucas (Keyruu). Licensed under the [EUPL-1.2](LICENSE).

This covers the code and my own texts. It does not cover the music in `public/audio`, the covers, the fonts, the logos in `public/icons` or the Traverse Town model, which belong to their owners.
