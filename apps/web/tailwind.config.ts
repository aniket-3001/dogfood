import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#FAFAF8",
        surface: "#FFFFFF",
        "surface-alt": "#F1F0EA",
        line: "#E3E1D8",
        ink: "#17181D",
        muted: "#63636E",
        accent: {
          DEFAULT: "#5B4FE0",
          dark: "#4438B8",
          soft: "#EEECFB",
        },
        pulse: {
          DEFAULT: "#EF5A2A",
          soft: "#FDEAE1",
        },
        success: {
          DEFAULT: "#1C8A5C",
          soft: "#E4F3EA",
        },
        warning: {
          DEFAULT: "#A9760B",
          soft: "#F6EEDA",
        },
        danger: {
          DEFAULT: "#C4432E",
          soft: "#FAE7E1",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "-apple-system", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
