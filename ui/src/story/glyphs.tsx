// Journey Studio's own pictograms. One glyph per meaning, drawn on a 24 grid, two tones:
// the outline is the object, the filled part (class "g-fill") is what the action does to it.
import type { ReactNode } from "react";
import type { Action } from "../lib/types";

export type GlyphName = Action | "start" | "seen" | "comment" | "url" | "streak" | "proof";

const PATHS: Record<GlyphName, ReactNode> = {
  // A pointer with the press radiating from its tip.
  click: (
    <>
      <path className="g-fill" d="M9 8.5l10.2 4.1-4.3 1.6-1.6 4.3z" />
      <path d="M9 8.5l10.2 4.1-4.3 1.6-1.6 4.3z" />
      <path d="M5.2 3.2l1.3 2.4M2.8 7.6l2.5.7M9.9 2.6l-.5 2.6" />
    </>
  ),
  // A field with letters arriving and a caret.
  fill: (
    <>
      <rect x="2.5" y="6.5" width="19" height="11" rx="3" />
      <path className="g-fill g-solid" d="M6 10.5h1.6v3H6zM9.2 10.5h1.6v3H9.2z" />
      <path d="M14 9.5v5" />
    </>
  ),
  // A keycap, pressed.
  press: (
    <>
      <rect className="g-fill" x="5" y="4.5" width="14" height="12" rx="3" />
      <rect x="5" y="4.5" width="14" height="12" rx="3" />
      <path d="M3.5 13.5v3a3 3 0 003 3h11a3 3 0 003-3v-3" />
      <path d="M9.5 10.5h5" />
    </>
  ),
  // A list with one row chosen.
  select: (
    <>
      <rect x="3" y="3.5" width="18" height="17" rx="3" />
      <rect className="g-fill g-solid" x="5.6" y="10" width="12.8" height="4" rx="1.4" />
      <path d="M7 7.2h7M7 16.8h9" />
    </>
  ),
  // A box being ticked.
  check: (
    <>
      <rect className="g-fill" x="4" y="4" width="16" height="16" rx="4" />
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M8.2 12.3l2.7 2.7 5-5.6" />
    </>
  ),
  // The same box, emptied.
  uncheck: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M9 12h6" />
    </>
  ),
  // A pointer resting, with a halo.
  hover: (
    <>
      <circle className="g-fill" cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="7" strokeDasharray="2.2 2.6" />
      <path d="M10 10l9.5 3.8-4 1.5-1.5 4z" />
    </>
  ),
  // A window with an arrow travelling into its address bar.
  goto: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="3" />
      <path d="M2.5 9h19" />
      <path className="g-accent" d="M7.5 14.5h8M12.5 11.8l3 2.7-3 2.7" />
    </>
  ),
  // An eye that has confirmed what it saw.
  expect: (
    <>
      <path className="g-fill" d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  // Where the journey begins: a marker on the ground.
  start: (
    <>
      <path className="g-fill" d="M7 4.5h10.5l-2.6 3.75 2.6 3.75H7z" />
      <path d="M7 4.5h10.5l-2.6 3.75 2.6 3.75H7zM7 3v18" />
      <path d="M4 21h6" />
    </>
  ),
  // A check that held: seen and confirmed.
  seen: (
    <>
      <circle className="g-fill" cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8 12.4l2.8 2.8 5.2-5.9" />
    </>
  ),
  comment: (
    <>
      <path className="g-fill" d="M4 6.5a3 3 0 013-3h10a3 3 0 013 3v7a3 3 0 01-3 3h-5l-4.5 4v-4H7a3 3 0 01-3-3z" />
      <path d="M4 6.5a3 3 0 013-3h10a3 3 0 013 3v7a3 3 0 01-3 3h-5l-4.5 4v-4H7a3 3 0 01-3-3z" />
      <path d="M8.5 8.5h7M8.5 11.8h4.5" />
    </>
  ),
  // Passes in a row: a flame.
  streak: (
    <>
      <path className="g-fill g-solid" d="M12 21c-3.6 0-6.2-2.5-6.2-6 0-2.6 1.5-4.300 2.900-6 .5 1.500 1.300 2.300 2.200 2.600C10.500 8.200 11.300 5 13.800 3c.2 3 4.400 5.400 4.400 11.200 0 4-2.700 6.800-6.200 6.800z" />
      <path d="M12 21c-3.6 0-6.2-2.5-6.2-6 0-2.6 1.5-4.300 2.900-6 .5 1.500 1.300 2.300 2.200 2.600C10.500 8.200 11.300 5 13.800 3c.2 3 4.400 5.400 4.400 11.200 0 4-2.700 6.800-6.200 6.800z" />
    </>
  ),
  // Proven: a shield with a tick.
  proof: (
    <>
      <path className="g-fill" d="M12 3l7.500 2.800v5.400c0 4.600-3.100 8.200-7.500 9.800-4.400-1.600-7.500-5.200-7.500-9.800V5.800z" />
      <path d="M12 3l7.500 2.800v5.400c0 4.600-3.100 8.200-7.500 9.800-4.400-1.600-7.500-5.200-7.500-9.800V5.800z" />
      <path d="M8.600 12.200l2.400 2.400 4.400-5" />
    </>
  ),
  url: (
    <>
      <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.700-5.700l-1 1" />
      <path d="M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1" />
    </>
  ),
};

/** `tone` picks the colour role: act (indigo), see (green), say (amber), or none to inherit. */
export function Glyph({ name, size = 18, tone, className }: { name: GlyphName; size?: number; tone?: "act" | "see" | "say"; className?: string }) {
  return (
    <svg className={["glyph", tone && `is-${tone}`, className].filter(Boolean).join(" ")} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name]}
    </svg>
  );
}

/** The pointer used on the stage. Drawn large, with a white edge so it reads on any app. */
export function Pointer({ down }: { down?: boolean }) {
  return (
    <svg className={down ? "sb-pointer is-down" : "sb-pointer"} width="30" height="30" viewBox="0 0 30 30" aria-hidden>
      <path d="M5 3l19.5 8.2-8.200 2.900-2.900 8.200z" fill="#14161d" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
