"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/client";
import { Button, Notice } from "@/components/ui";

export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportError(error), [error]);
  return (
    <div className="max-w-lg space-y-3">
      <h1 className="text-2xl font-bold">This page stopped working</h1>
      <Notice tone="warn">Your saved work is safe. Reload the page, and tell the person who runs this site if this keeps happening.</Notice>
      <Button onClick={reset}>Reload the page</Button>
    </div>
  );
}
