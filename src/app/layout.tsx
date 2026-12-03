import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SPRKS Archive",
  description: "A public-safe SPRKS project skeleton",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}