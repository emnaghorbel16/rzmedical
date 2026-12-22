import path from "path";
import { generateCatalog } from "./lib/catalog-generator.mjs";

generateCatalog({
  slug: "petit-equipement",
  categoryLabel: "Petit Équipement",
  documentTitle: "Catalogue Petit Équipement — Randz Medical",
  coverTitleHtml: "Petit<br/>Équipement",
  coverSubtitle:
    "Sélection de dispositifs et d'équipements médico-dentaires de haute précision pour les cabinets dentaires, cliniques et laboratoires en Tunisie.",
  pillars: [
    "Endodontie & Apex",
    "Implantologie & Chirurgie",
    "Imagerie & Scanners 3D",
    "Prophylaxie & Détartrage",
    "Photopolymérisation",
    "Stérilisation & Optique",
  ],
  headerBreadcrumb: "CATALOGUE DENTAIRE  ·  PETIT ÉQUIPEMENT",
  subcategoryIds: [12, 26],
  outputPdf: path.join("e:/rzmedical", "catalogue-petit-equipement-randz-medical.pdf"),
}).catch((err) => {
  console.error("❌ Erreur lors de la génération :", err);
  process.exit(1);
});
