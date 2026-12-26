import type { Metadata } from "next";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/instrument-sans";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plinkmind AI Marketing",
  description: "One workspace for Plinkmind's AI marketing team.",
};

// Runs before the page is drawn, so a light page never flashes dark first.
const THEME = `try{if(localStorage.getItem("pm.theme")==="light")document.documentElement.dataset.theme="light"}catch{}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body>{children}</body>
    </html>
  );
}
