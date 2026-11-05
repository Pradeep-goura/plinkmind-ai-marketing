import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-dvh grid place-items-center p-6 text-center">
      <div>
        <h1 className="text-3xl font-bold">Page not found</h1>
        <p className="text-ink-2 mt-2">This link does not lead anywhere in the workspace.</p>
        <Link href="/" className="inline-block mt-4 font-semibold text-ultra underline">Go to the dashboard</Link>
      </div>
    </main>
  );
}
