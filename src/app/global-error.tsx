"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/client";
import "./globals.css";

/** Shown when even the frame of the app broke, so it uses nothing else from the app. */
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportError(error), [error]);
  return (
    <html lang="en">
      <body>
        <main className="min-h-dvh grid place-items-center p-6">
          <div className="max-w-md space-y-3">
            <h1 className="text-2xl">The app stopped working</h1>
            <p className="text-ink-2">Your saved work is safe. Reload the page.</p>
            <button onClick={reset} className="rounded-full bg-ultra px-5 py-2.5 text-sm font-semibold text-white">Reload</button>
          </div>
        </main>
      </body>
    </html>
  );
}
