/** "RIG" drawn in the app icon's stamped block style; its R is the icon's mark. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <svg
      role="img"
      aria-label="Rig"
      viewBox="0 0 1116 424"
      className={`w-auto ${className}`}
      fill="currentColor"
      fillRule="evenodd"
    >
      <path d="M0 0H424V424H0Z M156 84H280V172H156Z M156 424V290L290 424Z M424 220L340 290L424 360Z" />
      <path d="M480 0H636V424H480Z" />
      <path d="M692 0H1116V110H832V314H1006V212H1116V424H692Z" />
    </svg>
  );
}
