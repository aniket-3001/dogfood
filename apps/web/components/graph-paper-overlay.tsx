// A pastel-blue square grid across the full page, behind everything else
// (including DecorativeBackground's rings/dots/squares) — a graph-paper
// backdrop rather than a solid color. Thin (1px) lines, so it reads as
// texture rather than competing with the content on top of it.
// Fixed + pointer-events-none + -z-20, same treatment as every other
// decorative layer in this app: never intercepts a click, never scrolls.
//
// Found live: 50% opacity looked right in light mode but far too loud in
// dark mode — the same alpha against a near-black background is a much
// higher-contrast blue than against near-white paper, and it was fighting
// with the hero text. Opacity now comes from --graph-paper-opacity
// (globals.css), which is themed the same way every color in this app
// is — a CSS variable flipped under [data-theme="dark"], not JS.
export function GraphPaperOverlay() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-20"
      style={{
        backgroundImage:
          "linear-gradient(rgb(147 197 253 / var(--graph-paper-opacity)) 1px, transparent 1px), " +
          "linear-gradient(90deg, rgb(147 197 253 / var(--graph-paper-opacity)) 1px, transparent 1px)",
        backgroundSize: "32px 32px",
      }}
    />
  );
}
