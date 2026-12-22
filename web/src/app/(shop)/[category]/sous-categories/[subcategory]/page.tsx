import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getVisibleCategories, getSubcategories } from "@/lib/api";
import { findCategoryBySlug, findSubcategoriesBySlug } from "@/lib/slug";
import { CategoryCatalog } from "@/components/category/CategoryCatalog";

type Props = {
  params: Promise<{ category: string; subcategory: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category: catSlug, subcategory: subcatSlug } = await params;
  const categories = await getVisibleCategories();
  const subcategories = await getSubcategories();
  
  const cat = findCategoryBySlug(categories, catSlug);
  const matching = cat
    ? findSubcategoriesBySlug(subcategories, subcatSlug).filter((s) => s.categorieId === cat.id)
    : [];
  const sub = matching.find((s) => /[àâäéèêëîïôöùûüç]/i.test(s.nom)) ?? matching[0];
  
  if (!cat || !sub) return {};
  
  return {
    title: `${sub.nom} | ${cat.nom}`,
    description: `Découvrez nos produits de la gamme ${sub.nom} dans la catégorie ${cat.nom}.`,
  };
}

export default async function CategorySubcategoryPage({ params, searchParams }: Props) {
  const [{ category: catSlug, subcategory: subcatSlug }, sp] = await Promise.all([params, searchParams]);
  const categories = await getVisibleCategories();
  const subcategories = await getSubcategories();
  
  const category = findCategoryBySlug(categories, catSlug);
  const matching = category
    ? findSubcategoriesBySlug(subcategories, subcatSlug).filter((s) => s.categorieId === category.id)
    : [];

  if (!category || matching.length === 0) {
    notFound();
  }

  // Inject single or merged subcategory IDs into searchParams for CategoryCatalog
  const modifiedSearchParams =
    matching.length > 1
      ? {
          ...sp,
          sousCategorieIds: matching.map((s) => s.id).join(","),
        }
      : {
          ...sp,
          sousCategorieId: String(matching[0].id),
        };

  return (
    <CategoryCatalog
      category={category}
      searchParams={modifiedSearchParams}
    />
  );
}
