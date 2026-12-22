import { getApiUrl } from "./api";

/**
 * Télécharge le catalogue PDF premium d'une sous-catégorie depuis le backend.
 */
export async function downloadSubcategoryCatalogPdf(
  subcategoryId: number,
  subcategoryName: string,
): Promise<void> {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("rzm_token") || localStorage.getItem("token")
      : null;

  const res = await fetch(`${getApiUrl()}/subcategories/${subcategoryId}/catalog-pdf`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    let msg = "Erreur lors de la génération du catalogue PDF";
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {}
    throw new Error(msg);
  }

  const blob = await res.blob();
  const safeSlug = subcategoryName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const fallbackName = `catalogue-${safeSlug || subcategoryId}-randz-medical.pdf`;

  const disposition = res.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackName;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
