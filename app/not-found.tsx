import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-5 text-center text-foreground">
      <p className="font-mono text-xs text-muted-foreground">404</p>
      <h1 className="mt-2 font-display text-4xl font-bold tracking-tight">
        Page not found
        <span aria-hidden className="roam-cursor" />
      </h1>
      <p className="mt-3 max-w-[420px] text-sm text-muted-foreground">
        That route does not exist in Roam. Head back to the agent canvas.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-pixel transition-transform duration-100 hover:bg-primary/90 active:translate-x-[3px] active:translate-y-[3px] active:shadow-none"
      >
        Back to Roam
      </Link>
    </main>
  );
}
