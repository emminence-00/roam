"use client";

import { useEffect, useState } from "react";

/**
 * Subscribes to a CSS media query. Returns `false` during SSR and the first
 * client render so markup stays hydration-safe, then updates after mount.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [query]);

  return matches;
}
