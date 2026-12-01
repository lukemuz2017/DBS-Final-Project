"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { DEMO_PROFILES } from "@/lib/demo";
import type { Profile, SavingsStyle } from "@/lib/types";

// Pick a demo person: one tile each, a short line on their situation. The savings style
// is changed inside the demo (Account Details → Money rules), not here.

const SHORT: Record<string, string> = {
  freelance: "Seasonal client work. Wedding season just ended; winter runs on smaller jobs and slow invoices.",
  gig: "Gig apps pay every week, never the same amount. Most months it's just enough.",
  steady: "Salaried after years of gig work, building savings.",
  student: "MBA student living on loans and a summer internship.",
};

/** `basePath`: where demos live, e.g. "/dashboard" or "/app/preview". */
export function DemoChooser({ basePath }: { basePath: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {DEMO_PROFILES.map((p) => (
        <Link
          key={p.slug}
          href={`${basePath}/${p.slug}`}
          className="card group flex flex-col gap-3 p-6 transition hover:-translate-y-0.5 hover:ring-2 hover:ring-accent/40"
        >
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-accent-soft font-bold text-accent-strong">{p.initials}</span>
            <div>
              <div className="font-display text-xl font-bold">{p.name.split(" ")[0]}</div>
              <div className="text-sm text-muted">{p.role} · {p.city}</div>
            </div>
          </div>
          <p className="text-sm">{SHORT[p.slug] ?? p.blurb}</p>
          <span className="mt-auto text-sm font-bold text-accent-strong group-hover:underline">Show me {p.name.split(" ")[0]}&apos;s demo →</span>
        </Link>
      ))}
    </div>
  );
}

const isStyle = (s: string | null): s is SavingsStyle => s === "safe" || s === "balanced" || s === "push";

/**
 * The savings style picked in the chooser (?style=...), applied to a demo profile.
 * Read inside <Suspense> (it uses the URL).
 */
export function useChosenStyle(base: Profile): { profile: Profile; style?: SavingsStyle; query: string } {
  const raw = useSearchParams().get("style");
  const style = isStyle(raw) ? raw : undefined;
  const profile = useMemo(() => (style ? { ...base, rules: { ...base.rules, savingsStyle: style } } : base), [base, style]);
  return { profile, style, query: style ? `?style=${style}` : "" };
}
