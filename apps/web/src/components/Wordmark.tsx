"use client";

import { useId } from "react";

/** "RIG" drawn in the app icon's stamped block style; its R is the icon's mark. */
export function Wordmark({ className = "" }: { className?: string }) {
  const gradId = useId();
  return (
    <svg
      role="img"
      aria-label="Rig"
      viewBox="0 0 1116 424"
      className={`w-auto ${className}`}
      fillRule="evenodd"
    >
      <defs>
        {/* Hard split edge: R top-left (0,0) → G bottom-right (1116,424).
            Gradient is perpendicular so that diagonal is the color boundary. */}
        <linearGradient
          id={gradId}
          gradientUnits="userSpaceOnUse"
          x1="982"
          y1="-904"
          x2="134"
          y2="1328"
        >
          <stop offset="0" stopColor="#0071e3" />
          <stop offset="0.5" stopColor="#0071e3" />
          <stop offset="0.5" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <g fill={`url(#${gradId})`}>
        <path d="M0 0H424V424H0Z M156 84H280V172H156Z M156 424V290L290 424Z M424 220L340 290L424 360Z" />
        <path d="M480 0H636V424H480Z" />
        <path d="M692 0H1116V110H832V314H1006V212H1116V424H692Z" />
      </g>
    </svg>
  );
}
