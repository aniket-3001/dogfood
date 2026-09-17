// A fixed, viewport-relative scatter of the app's own shapes — rings,
// filled dots, rotated squares — built from tokens already in the
// palette (accent, pulse, ink), never a new color. Lives in
// the wide-screen margins outside the max-w-5xl content column, so it
// never competes with anything a person actually reads or clicks:
// pointer-events-none, fixed (doesn't scroll, doesn't shift per-page),
// and painted behind everything else via -z-10. Only appears from `lg:`
// up — below that the margins are too narrow for a shape to sit in
// without drifting into the content column.
//
// Found live: these used to pull the `-soft` badge tokens (accent-soft,
// pulse-soft, line) at full opacity. Those tokens are tuned to sit
// almost invisibly behind badge text, and in light mode they're pale
// enough (e.g. accent-soft `238 236 251` vs. a paper background of
// `250 250 248`) that the shapes nearly vanished — while in dark mode
// the same tokens happen to be dark, saturated tints against a
// near-black paper, so they read fine there. Using the base accent/
// pulse/ink colors at low opacity instead gives a visible tint in both
// themes from the same classes, no theme-conditional styling needed.
//
// Motion (decorative-drift/-spin keyframes, globals.css): rings and dots
// drift up and down; squares rotate continuously instead of sitting at a
// fixed tilt. Duration is roughly tied to size — bigger shapes move
// slower, smaller ones livelier — same idea as real mass/inertia, not a
// strict formula. `motion-safe:` means a visitor with
// prefers-reduced-motion set sees the exact static scatter this
// component used to render, no separate reduced-motion rule needed.
// First pass at these durations (7-46s) was too subtle to notice without
// staring; sped up so the motion reads at a glance.
//
// Rendered once, in the root layout, so every route gets it for free
// rather than each page carrying its own copy.
export function DecorativeBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* left margin, top to bottom */}
      <span className="absolute left-[3%] top-[10%] hidden h-8 w-8 rounded-full border-2 border-accent/35 motion-safe:animate-[decorative-drift_4s_ease-in-out_0s_infinite] lg:block" />
      <span className="absolute left-[8%] top-[16%] hidden h-2.5 w-2.5 rounded-full bg-pulse/45 motion-safe:animate-[decorative-drift-sm_2s_ease-in-out_0.4s_infinite] lg:block" />
      <span className="absolute left-[2%] top-[30%] hidden h-4 w-4 rounded-md border-2 border-ink/20 motion-safe:animate-[decorative-spin-cw_14s_linear_infinite] xl:block" />
      <span className="absolute left-[9%] top-[38%] hidden h-16 w-16 rounded-full border-2 border-ink/20 motion-safe:animate-[decorative-drift_6s_ease-in-out_0.8s_infinite] xl:block" />
      <span className="absolute left-[4%] top-[52%] hidden h-3 w-3 rounded-full bg-accent/40 motion-safe:animate-[decorative-drift-sm_2s_ease-in-out_1.2s_infinite] lg:block" />
      <span className="absolute left-[10%] top-[62%] hidden h-6 w-6 rounded-md border-2 border-pulse/35 motion-safe:animate-[decorative-spin-ccw_18s_linear_infinite] lg:block" />
      <span className="absolute left-[3%] top-[74%] hidden h-11 w-11 rounded-full border-2 border-accent/35 motion-safe:animate-[decorative-drift_4s_ease-in-out_0.3s_infinite] xl:block" />
      <span className="absolute left-[8%] top-[86%] hidden h-2 w-2 rounded-full bg-ink/25 motion-safe:animate-[decorative-drift-sm_2s_ease-in-out_0.9s_infinite] lg:block" />

      {/* right margin, top to bottom */}
      <span className="absolute right-[4%] top-[12%] hidden h-14 w-14 rounded-full border-2 border-ink/20 motion-safe:animate-[decorative-drift_6s_ease-in-out_0.6s_infinite] xl:block" />
      <span className="absolute right-[10%] top-[22%] hidden h-5 w-5 rounded-md border-2 border-accent/35 motion-safe:animate-[decorative-spin-cw_14s_linear_infinite] lg:block" />
      <span className="absolute right-[3%] top-[34%] hidden h-3 w-3 rounded-full bg-pulse/45 motion-safe:animate-[decorative-drift-sm_2s_ease-in-out_0.2s_infinite] lg:block" />
      <span className="absolute right-[9%] top-[46%] hidden h-9 w-9 rounded-full border-2 border-pulse/35 motion-safe:animate-[decorative-drift_4s_ease-in-out_1.1s_infinite] xl:block" />
      <span className="absolute right-[5%] top-[58%] hidden h-4 w-4 rounded-md border-2 border-ink/20 motion-safe:animate-[decorative-spin-ccw_18s_linear_infinite] lg:block" />
      <span className="absolute right-[11%] top-[68%] hidden h-2.5 w-2.5 rounded-full bg-accent/40 motion-safe:animate-[decorative-drift-sm_2s_ease-in-out_0s_infinite] lg:block" />
      <span className="absolute right-[4%] top-[80%] hidden h-20 w-20 rounded-full border-2 border-accent/35 motion-safe:animate-[decorative-drift_6s_ease-in-out_1.4s_infinite] xl:block" />
      <span className="absolute right-[10%] top-[90%] hidden h-3 w-3 rounded-full bg-ink/25 motion-safe:animate-[decorative-drift-sm_2s_ease-in-out_0.5s_infinite] lg:block" />
    </div>
  );
}
