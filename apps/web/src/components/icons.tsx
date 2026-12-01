// Ported from legacy/Embroidery-Maker.html toolbar and top bar markup, inline SVG icons copied verbatim (the original MVP, GPL-3.0-or-later)
import type { ReactElement } from 'react';
export const toolIcons: Record<string, ReactElement> = {
  select: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M5 3l14 7-6 2-3 6z" fill="currentColor" fillOpacity=".15" />
    </svg>
  ),
  picture: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="M4 18l5-5 4 4 3-3 4 4" />
    </svg>
  ),
  trace: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 20l3-1 11-11-2-2L5 17z" />
      <path d="M14 6l2-2 2 2-2 2" />
      <path d="M3 9c2-4 6-6 9-5M21 15c-2 4-6 6-9 5" strokeDasharray="2 2.5" />
    </svg>
  ),
  text: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M5 6V4h14v2M12 4v16M9 20h6" />
    </svg>
  ),
  shape: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M12 20s-7-4.3-7-9.3A3.7 3.7 0 0112 8.4a3.7 3.7 0 017 2.3c0 5-7 9.3-7 9.3z" />
    </svg>
  ),
  brush: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18.5 3.5l2 2L11 15l-2-2z" />
      <path
        d="M9 13c-2 0-3.5 1.5-3.5 3.5 0 1.2-.8 2.3-2 2.5 1 1 2.5 1.5 4 1.5a4 4 0 004-4z"
        fill="currentColor"
        fillOpacity=".2"
      />
    </svg>
  ),
  eraser: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M14 4l6 6-9 9H6l-3-3z" />
      <path d="M9 9l6 6M6 19h14" />
    </svg>
  ),
  templates: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" fill="currentColor" fillOpacity=".15" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" fill="currentColor" fillOpacity=".15" />
      <rect x="13" y="13" width="8" height="8" rx="1.5" />
    </svg>
  ),
  layers: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M12 3l9 5-9 5-9-5z" fill="currentColor" fillOpacity=".15" />
      <path d="M3 12.5l9 5 9-5M3 17l9 5 9-5" />
    </svg>
  ),
  bucket: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M4 11l7-7 8 8-7 7z" fill="currentColor" fillOpacity=".15" />
      <path d="M11 4L8 1M19 15s2 2.5 2 4a2 2 0 01-4 0c0-1.5 2-4 2-4z" />
    </svg>
  ),
};

export const topIcons: Record<'undo' | 'redo' | 'new' | 'open' | 'save' | 'export', ReactElement> =
  {
    undo: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 14L4 9l5-5" />
        <path d="M4 9h11a5 5 0 010 10h-3" />
      </svg>
    ),
    redo: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M15 14l5-5-5-5" />
        <path d="M20 9H9a5 5 0 000 10h3" />
      </svg>
    ),
    new: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z" />
        <path d="M14 3v6h6M12 12v6M9 15h6" />
      </svg>
    ),
    open: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
      </svg>
    ),
    save: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 3h11l3 3v13a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z" />
        <path d="M7 3v6h8V3M7 21v-7h10v7" />
      </svg>
    ),
    export: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="8" />
        <path d="M8 12h8M12 8v8" />
      </svg>
    ),
  };
