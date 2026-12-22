import path from "path";
import { generateCatalog } from "./lib/catalog-generator.mjs";

generateCatalog({
  slug: "gros-equipement",
  categoryLabel: "Gros Équipement",
  documentTitle: "Catalogue Gros Équipement — Randz Medical",
  coverTitleHtml: "Gros<br/>Équipement",
  coverSubtitle:
    "Sélection de fauteuils dentaires, systèmes d'imagerie radiologique, autoclaves et équipements lourds pour les cabinets dentaires et cliniques en Tunisie.",
  pillars: [
    "Fauteuils Dentaires",
    "Autoclaves Classe B",
    "Radiologie Dentaire",
    "Aspiration Chirurgicale",
    "Compresseurs Médicaux",
    "Microscopie & Chirurgie",
  ],
  headerBreadcrumb: "CATALOGUE DENTAIRE  ·  GROS ÉQUIPEMENT",
  subcategoryIds: [8, 22],
  outputPdf: path.join("e:/rzmedical", "catalogue-gros-equipement-randz-medical.pdf"),
}).catch((err) => {
  console.error("❌ Erreur lors de la génération :", err);
  process.exit(1);
});
