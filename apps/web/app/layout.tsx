import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "HackPulse",
  description: "A self-hosted, API-first hackathon submission-and-judging portal.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
