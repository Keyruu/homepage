// yoinked from https://mfyz.com/generate-beautiful-og-images-astro-satori/
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import fs from "fs";
import path from "path";

interface OgPost {
  readonly title: string;
  readonly description: string;
}

export async function generateOgImageBuffer(post: OgPost) {
  const svg = await generateOgImage(post);
  const resvg = new Resvg(svg);
  const pngData = resvg.render();
  return pngData.asPng();
}

function loadFont(name: string) {
  const fontPath = [".ttf", ".woff", ".woff2"]
    .map((ext) => path.resolve(`./public/fonts/${name}${ext}`))
    .find((p) => fs.existsSync(p));
  // Missing font is an unrecoverable build-time error; throw to fail the build fast.
  // eslint-disable-next-line functional/no-throw-statements
  if (fontPath === undefined) throw new Error(`Font not found: ${name}`);
  return fs.readFileSync(fontPath);
}

function truncateText(text: string, maxLength: number) {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + "...";
}

async function generateOgImage(post: OgPost) {
  const zodiakFont = loadFont("Zodiak-Extrabold");
  const satoshiRegular = loadFont("Satoshi-Regular");
  const logo = fs.readFileSync("./public/keyruu_logo.png");

  const svg = await satori(
    {
      type: "div",
      props: {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          background: `linear-gradient(135deg, #0a0c14 0%, #0f1529 50%, #0a0c14 100%)`,
          position: "relative",
          overflow: "hidden",
        },
        children: [
          {
            type: "div",
            props: {
              style: {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                background:
                  "radial-gradient(ellipse at 20% 0%, rgba(43, 101, 255, 0.15) 0%, transparent 50%)",
              },
            },
          },
          {
            type: "div",
            props: {
              style: {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                background:
                  "radial-gradient(ellipse at 80% 20%, rgba(4, 54, 84, 0.4) 0%, transparent 50%)",
              },
            },
          },
          {
            type: "div",
            props: {
              style: {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                background:
                  "radial-gradient(ellipse at 50% 100%, rgba(10, 12, 20, 0.5) 0%, transparent 70%)",
              },
            },
          },
          {
            type: "div",
            props: {
              style: {
                // Positioned like the gradients before it, so it paints on top of them.
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                padding: "60px",
                textAlign: "center",
                maxWidth: "900px",
              },
              children: [
                {
                  type: "h1",
                  props: {
                    style: {
                      fontSize: "84px",
                      fontWeight: 800,
                      color: "#c8d7eb",
                      fontFamily: "Zodiak",
                      lineHeight: 1.1,
                      marginBottom: "28px",
                      textShadow: "0 4px 20px rgba(0, 0, 0, 0.5)",
                    },
                    children: truncateText(post.title, 80),
                  },
                },
                {
                  type: "p",
                  props: {
                    style: {
                      fontSize: "32px",
                      color: "rgba(200, 215, 235, 0.7)",
                      fontFamily: "Satoshi",
                      lineHeight: 1.4,
                      maxWidth: "850px",
                    },
                    children: truncateText(post.description, 120),
                  },
                },
              ],
            },
          },
          {
            type: "img",
            props: {
              src: `data:image/png;base64,${logo.toString("base64")}`,
              style: {
                position: "absolute",
                bottom: "40px",
                right: "50px",
                width: "100px",
                height: "60px",
                opacity: 0.9,
              },
            },
          },
          {
            type: "div",
            props: {
              style: {
                position: "absolute",
                top: "50px",
                left: "50px",
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                background: "#2b65ff",
                boxShadow: "0 0 20px #2b65ff, 0 0 40px #2b65ff",
              },
            },
          },
        ],
      },
    },
    {
      width: 1200,
      height: 630,
      embedFont: true,
      fonts: [
        {
          name: "Zodiak",
          data: zodiakFont,
          style: "normal",
          weight: 800,
        },
        {
          name: "Satoshi",
          data: satoshiRegular,
          style: "normal",
          weight: 400,
        },
      ],
    },
  );

  return svg;
}
