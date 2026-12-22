/**
 * Utilitaires de normalisation de slugs pour le routing catégorie-centrique.
 *
 * Convention :
 *  • Les slugs sont en minuscules, accents retirés, espaces → tirets.
 *  • Le slug est dérivé du `nom` de la catégorie/sous-catégorie/marque.
 *  • Les IDs sont préférés pour l'API ; les slugs servent au routing URL.
 */

/** Convertit une chaîne en slug URL-friendly. */
export function toSlug(str: string): string {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // retire les diacritiques
    .replace(/[^a-z0-9\s-]/g, "")   // retire les caractères spéciaux
    .trim()
    .replace(/[\s_]+/g, "-")         // espaces & underscores → tirets
    .replace(/-+/g, "-");            // tirets consécutifs → un seul
}

/** Compare un nom avec un slug (insensible à la casse et aux accents). */
export function matchesSlug(nom: string | undefined, slug: string | undefined): boolean {
  if (!nom || !slug) return false;
  return toSlug(nom) === slug.toLowerCase();
}

/** Retrouve une catégorie depuis un slug. */
export function findCategoryBySlug<T extends { nom: string }>(
  categories: T[],
  slug: string,
): T | undefined {
  return categories.find((c) => matchesSlug(c.nom, slug));
}

/** Retrouve une sous-catégorie depuis un slug. */
export function findSubcategoryBySlug<T extends { nom: string }>(
  subcategories: T[],
  slug: string,
): T | undefined {
  return subcategories.find((s) => matchesSlug(s.nom, slug));
}

/** Retrouve toutes les sous-catégories correspondant à un même slug (ex: variantes accentuées). */
export function findSubcategoriesBySlug<T extends { nom: string }>(
  subcategories: T[],
  slug: string,
): T[] {
  return subcategories.filter((s) => matchesSlug(s.nom, slug));
}

export interface GroupedSubcategory<T> {
  key: string;
  primary: T;
  ids: number[];
  idsParam: string;
  totalCount: number;
}

/**
 * Regroupe les sous-catégories qui partagent le même slug normalisé
 * (ex: "PETITS EQUIPEMENTS" + "PETITS ÉQUIPEMENTS") afin de fusionner
 * leurs produits et compteurs sur le site.
 */
export function groupSubcategories<
  T extends { id: number; nom: string; image?: string | null; _count?: { produits: number } },
>(subcategories: T[]): GroupedSubcategory<T>[] {
  const groups = new Map<string, GroupedSubcategory<T>>();
  for (const sub of subcategories) {
    const key = toSlug(sub.nom);
    const existing = groups.get(key);
    const count = sub._count?.produits ?? 0;
    if (!existing) {
      groups.set(key, {
        key,
        primary: sub,
        ids: [sub.id],
        idsParam: String(sub.id),
        totalCount: count,
      });
    } else {
      existing.ids.push(sub.id);
      existing.idsParam = existing.ids.join(",");
      existing.totalCount += count;
      // Préférer un libellé accentué/illustré comme représentant principal
      const hasAccents = /[àâäéèêëîïôöùûüç]/i.test(sub.nom);
      const primaryHasAccents = /[àâäéèêëîïôöùûüç]/i.test(existing.primary.nom);
      if ((!existing.primary.image && sub.image) || (!primaryHasAccents && hasAccents)) {
        existing.primary = {
          ...sub,
          image: sub.image ?? existing.primary.image,
        };
      }
    }
  }
  return Array.from(groups.values());
}

/** Retrouve une marque depuis un slug. */
export function findBrandBySlug<T extends { nom: string }>(
  brands: T[],
  slug: string,
): T | undefined {
  return brands.find((b) => matchesSlug(b.nom, slug));
}
