import { useEffect, useState } from "react";

const SEEN = "rig.introSeen";

/**
 * Plays once, the first time Rig opens: light runs around the window edge while the Rig mark
 * fades in, then it all fades away. Click or press a key to skip. Skipped with reduced motion.
 * Add #intro to the URL to see it again.
 */
export function Intro() {
  const [show, setShow] = useState(() => {
    if (location.hash === "#intro") return true;
    if (localStorage.getItem(SEEN)) return false;
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    localStorage.setItem(SEEN, "1");
    if (!show) return;
    const done = () => setShow(false);
    const timer = setTimeout(done, 2900);
    window.addEventListener("keydown", done, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", done);
    };
  }, [show]);

  if (!show) return null;
  return (
    <div
      aria-hidden="true"
      onClick={() => setShow(false)}
      className="fixed inset-0 z-[100] overflow-hidden"
    >
      <div className="rig-intro-veil absolute inset-0 flex items-center justify-center bg-background">
        <div className="rig-intro-mark flex flex-col items-center gap-4">
          <img
            src="/icon.svg"
            alt=""
            className="size-20 drop-shadow-[0_8px_30px_rgba(34,211,238,0.25)]"
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 1116 424"
            className="h-7 w-auto text-foreground"
            fill="currentColor"
            fillRule="evenodd"
          >
            <path d="M0 0H424V424H0Z M156 84H280V172H156Z M156 424V290L290 424Z M424 220L340 290L424 360Z" />
            <path d="M480 0H636V424H480Z" />
            <path d="M692 0H1116V110H832V314H1006V212H1116V424H692Z" />
          </svg>
        </div>
      </div>
      <Beam />
    </div>
  );
}

/**
 * The light: dashes on the window's outline, all moving the same way at the same speed. A long
 * faint tail, a brighter middle and a short white head, with a blurred copy for the glow.
 * pathLength=1000, so dash lengths are fractions of the perimeter.
 */
function Beam() {
  // [dash length, color, width, opacity]; the head is drawn last, at the front of the tail.
  const layers: [number, string, number, number][] = [
    [260, "url(#rig-beam-tail)", 2, 0.55],
    [120, "url(#rig-beam-tail)", 2, 0.9],
    [34, "#ffffff", 2.5, 1],
  ];
  const rects = (glow: boolean) =>
    layers.map(([len, color, width, opacity]) => (
      <rect
        key={len}
        pathLength={1000}
        stroke={color}
        strokeWidth={glow ? width * 4 : width}
        strokeOpacity={glow ? opacity * 0.6 : opacity}
        // A leading gap pushes shorter dashes forward so they all end together: the head leads.
        strokeDasharray={`0 ${260 - len} ${len} 740`}
      />
    ));
  return (
    <svg
      className="rig-intro-beam pointer-events-none absolute inset-0 size-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="rig-beam-tail" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="0.5" stopColor="#22d3ee" />
          <stop offset="1" stopColor="#a78bfa" />
        </linearGradient>
        <filter id="rig-beam-glow" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      <g filter="url(#rig-beam-glow)">{rects(true)}</g>
      <g>{rects(false)}</g>
    </svg>
  );
}
