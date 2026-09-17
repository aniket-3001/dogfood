"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Wraps the page content in layout.tsx's <main>. Keying by pathname makes
// React treat this as a brand-new element on every navigation, which
// replays the fade — a plain remount, not a scroll/focus trick, so it
// doesn't touch Next's own scroll-to-top-on-navigate behavior at all.
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className="motion-safe:animate-[page-fade-in_320ms_ease-out]">
      {children}
    </div>
  );
}
