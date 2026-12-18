import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SwarmReview — parallel AI code review",
  description: "Specialist agents review your PR in parallel on Fireworks. Merged, deduped, ranked.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
