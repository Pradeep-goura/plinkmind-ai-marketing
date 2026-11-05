"use client";

import { Button, Notice } from "@/components/ui";

export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="max-w-lg space-y-3">
      <h1 className="text-2xl font-bold">This page stopped working</h1>
      <Notice tone="warn">Your saved work is safe. Reload the page, and check the server log if this keeps happening.</Notice>
      <Button onClick={reset}>Reload the page</Button>
    </div>
  );
}
