// A JS follower is the only way to animate a cursor: browsers ignore
// animated cursor images in CSS. The CSS url() cursors stay as fallback.
const HOTSPOT = 2;
const PRESS_SCALE = 0.84;

const buildCursor = (): HTMLDivElement => {
  const root = document.createElement("div");
  root.className = "site-cursor";
  root.setAttribute("aria-hidden", "true");
  const img = document.createElement("img");
  img.src = "/cursors/finger.png";
  img.alt = "";
  img.width = 32;
  img.height = 32;
  img.className = "site-cursor-finger";
  root.append(img);
  document.body.append(root);
  return root;
};

const BURST_LINES = 5;
const BURST_MS = 420;

// Five lines radiating out of the click point, then gone.
const spawnBurst = (clientX: number, clientY: number): void => {
  const burst = document.createElement("div");
  burst.className = "cursor-burst";
  burst.style.transform = `translate3d(${String(clientX)}px, ${String(clientY)}px, 0)`;
  const lines: HTMLSpanElement[] = [];
  for (let i = 0; i < BURST_LINES; i += 1) {
    const line = document.createElement("span");
    line.style.transform = `rotate(${String((360 / BURST_LINES) * i)}deg)`;
    burst.append(line);
    lines.push(line);
  }
  document.body.append(burst);

  for (const line of lines) {
    line.animate(
      [
        { transform: `${line.style.transform} translateY(2px) scaleY(0.5)`, opacity: 1 },
        {
          transform: `${line.style.transform} translateY(-12px) scaleY(1)`,
          opacity: 1,
          offset: 0.55,
        },
        { transform: `${line.style.transform} translateY(-20px) scaleY(1)`, opacity: 0 },
      ],
      { duration: BURST_MS, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
    );
  }

  window.setTimeout(() => {
    burst.remove();
  }, BURST_MS);
};

export function mountCursor(): void {
  // Touch-primary devices keep their own cursor behaviour.
  if (window.matchMedia("(pointer: coarse)").matches) return;

  const inGame = (): boolean => document.documentElement.classList.contains("game-mode");

  const root = buildCursor();
  const images = root.querySelectorAll("img");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const ready = Promise.all([...images].map((img) => img.decode())).catch(() => undefined);

  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  let pressed = false;
  let visible = false;
  let frame = 0;

  const paint = (): void => {
    frame = 0;
    const scale = pressed && !reduced ? PRESS_SCALE : 1;
    root.style.transform = `translate3d(${String(x - HOTSPOT)}px, ${String(y - HOTSPOT)}px, 0) scale(${String(scale)})`;
  };

  const schedule = (): void => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(paint);
  };

  const show = (): void => {
    if (visible) return;
    visible = true;
    root.classList.add("is-visible");
  };

  const hide = (): void => {
    visible = false;
    root.classList.remove("is-visible");
  };

  document.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    if (!inGame()) {
      hide();
      return;
    }
    x = event.clientX;
    y = event.clientY;
    show();
    schedule();
  });

  document.addEventListener("pointerdown", (event) => {
    if (inGame() && !reduced) spawnBurst(event.clientX, event.clientY);
    if (event.pointerType !== "mouse") return;
    pressed = true;
    root.classList.add("is-pressed");
    schedule();
  });

  document.addEventListener("pointerup", () => {
    if (!pressed) return;
    pressed = false;
    root.classList.remove("is-pressed");
    schedule();
  });

  document.addEventListener("pointerleave", hide);
  window.addEventListener("blur", hide);

  // The homepage fires this when the 3D town turns on or off: the glove only
  // replaces the native cursor while the town is on screen.
  document.addEventListener("game-mode", () => {
    document.documentElement.classList.toggle("has-site-cursor", inGame());
    if (!inGame()) hide();
  });

  void ready.then(() => {
    if (inGame()) document.documentElement.classList.add("has-site-cursor");
    root.classList.add("is-ready");
  });
}
