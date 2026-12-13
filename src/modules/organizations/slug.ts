import { RESERVED_SLUGS } from "./schemas";

/** Turns an organization name into a URL slug candidate ("St. Mary's Clinic" → "st-marys-clinic"). */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  if (slug.length >= 3 && !RESERVED_SLUGS.has(slug)) {
    return slug;
  }
  return `${slug || "org"}-workspace`.replace(/^-/, "");
}

/**
 * Picks the first free slug: the base, then base-2, base-3, ...
 * `isTaken` is evaluated inside the provisioning transaction; the unique index
 * on organizations.slug remains the final guarantee against races.
 */
export async function findAvailableSlug(
  base: string,
  isTaken: (slug: string) => Promise<boolean>,
  maxAttempts = 20,
): Promise<string | null> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const candidate = attempt === 1 ? base : `${base.slice(0, 60)}-${attempt}`;
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }
  return null;
}
