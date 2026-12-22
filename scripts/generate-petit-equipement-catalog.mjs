import fs from "fs";
import path from "path";
import { chromium } from "playwright";

const API_BASE = "https://api.randzmedical.com";
const WORKSPACE_ROOT = "e:/rzmedical";
const OUTPUT_PDF = path.join(WORKSPACE_ROOT, "catalogue-petit-equipement-randz-medical.pdf");
const CACHE_DIR = "C:/Users/dell/.gemini/antigravity/brain/f8863616-8d91-4e93-b2ab-64d137db38a4/scratch/catalog-cache";

fs.mkdirSync(CACHE_DIR, { recursive: true });

function normalizeText(s) {
  return (s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeHtml(str) {
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Formate fidèlement la description originale (sans inventer ni altérer le texte)
 * en convertissant les balises internes (*gras*, _italique_, [blue/green/red]).
 */
function formatDescriptionHtml(rawDesc) {
  const clean = (rawDesc || "").trim();
  if (!clean) return "<p>Aucune description disponible.</p>";

  const paragraphs = clean.split(/\n{2,}|\r\n{2,}/).filter((p) => p.trim().length > 0);
  return paragraphs
    .map((para) => {
      const parts = para
        .split(/(\*[^*]+\*|_[^_]+_|\[(?:red|blue|green)\][\s\S]*?\[\/(?:red|blue|green)\])/g)
        .filter(Boolean);

      const inner = parts
        .map((part) => {
          const bold = part.match(/^\*([^*]+)\*$/);
          if (bold) return `<strong class="desc-strong">${escapeHtml(bold[1])}</strong>`;

          const italic = part.match(/^_([^_]+)_$/);
          if (italic) return `<em class="desc-em">${escapeHtml(italic[1])}</em>`;

          const color = part.match(/^\[(red|blue|green)\]([\s\S]*?)\[\/\1\]$/);
          if (color) {
            const cls =
              color[1] === "blue"
                ? "desc-brand"
                : color[1] === "green"
                ? "desc-audience"
                : "desc-notice";
            return `<span class="${cls}">${escapeHtml(color[2])}</span>`;
          }

          return escapeHtml(part).replace(/\n/g, "<br/>");
        })
        .join("");

      return `<p>${inner}</p>`;
    })
    .join("");
}

function mimeFromExt(filePath) {
  const ext = path.extname(filePath.split("?")[0]).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

async function fetchAssetAsDataUri(relativeOrFullUrl, cacheKey) {
  if (!relativeOrFullUrl) return null;
  const fullUrl = relativeOrFullUrl.startsWith("http")
    ? relativeOrFullUrl
    : `${API_BASE}${relativeOrFullUrl.startsWith("/") ? "" : "/"}${relativeOrFullUrl}`;
  const ext = path.extname(fullUrl.split("?")[0]) || ".jpg";
  const cachePath = path.join(CACHE_DIR, `${cacheKey}${ext}`);

  let buf = null;
  if (fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0) {
    buf = fs.readFileSync(cachePath);
  } else {
    try {
      const res = await fetch(fullUrl);
      if (res.ok) {
        buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(cachePath, buf);
      } else {
        console.warn(`⚠️ Asset HTTP ${res.status}: ${fullUrl}`);
      }
    } catch (err) {
      console.warn(`⚠️ Asset fetch error (${fullUrl}): ${err.message}`);
    }
  }

  if (!buf || buf.length === 0) return null;
  return `data:${mimeFromExt(fullUrl)};base64,${buf.toString("base64")}`;
}

async function fetchJson(endpoint) {
  const res = await fetch(`${API_BASE}${endpoint}`);
  if (!res.ok) throw new Error(`API ${endpoint} returned HTTP ${res.status}`);
  return res.json();
}

function getTitleSizeClass(title) {
  const len = (title || "").length;
  if (len > 75) return "title-xs";
  if (len > 55) return "title-sm";
  if (len > 36) return "title-md";
  return "title-lg";
}

async function main() {
  console.log("1/5 Récupération des données depuis l'API Randz Medical...");
  const [sub12, sub26, brands, companyInfo] = await Promise.all([
    fetchJson("/api/products?sousCategorieId=12&limit=200"),
    fetchJson("/api/products?sousCategorieId=26&limit=200"),
    fetchJson("/api/brands"),
    fetchJson("/api/company-info"),
  ]);

  // Fusion et dédoublonnage des deux sous-catégories ("PETITS ÉQUIPEMENTS" + "PETITS EQUIPEMENTS")
  // Dédoublonnage par (nom normalisé + marque normalisée) afin de conserver deux produits homonymes de marques distinctes (ex. GUTTA CUTTER COXO vs AZDENT)
  const uniqueMap = new Map();
  for (const p of sub12) {
    const key = `${normalizeText(p.nom)}::${normalizeText(p.marque?.nom)}`;
    uniqueMap.set(key, p);
  }
  for (const p of sub26) {
    const key = `${normalizeText(p.nom)}::${normalizeText(p.marque?.nom)}`;
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, p);
    }
  }

  const products = Array.from(uniqueMap.values()).sort((a, b) =>
    (a.nom || "").localeCompare(b.nom || "", "fr", { sensitivity: "base" })
  );

  console.log(`   → ${products.length} produits uniques retenus dans Petit Équipement.`);

  // Index des logos de marques
  const brandLogoMap = new Map();
  for (const b of brands) {
    if (b.logo) brandLogoMap.set(b.id, b.logo);
  }

  console.log("2/5 Téléchargement et mise en cache des visuels et logos...");
  const companyLogoDataUri = await fetchAssetAsDataUri(
    companyInfo?.logoUrl || "/uploads/file-1790441034748-566086699.png",
    "company_logo"
  );

  const brandDataUris = new Map();
  for (const p of products) {
    const bId = p.marque?.id || p.marqueId;
    if (bId && !brandDataUris.has(bId)) {
      const logoRel = p.marque?.logo || brandLogoMap.get(bId);
      if (logoRel) {
        brandDataUris.set(bId, await fetchAssetAsDataUri(logoRel, `brand_${bId}`));
      } else {
        brandDataUris.set(bId, null);
      }
    }
  }

  const productData = [];
  for (let i = 0; i < products.length; i++) {
    const p = products[i];
    const imgRel = p.images && p.images.length > 0 ? p.images[0] : null;
    const imgDataUri = imgRel ? await fetchAssetAsDataUri(imgRel, `prod_${p.id}`) : null;
    const bId = p.marque?.id || p.marqueId;
    const brandName = p.marque?.nom && p.marque.nom !== "SANS MARQUE" ? p.marque.nom : null;
    const brandLogoUri = bId ? brandDataUris.get(bId) : null;

    productData.push({
      index: i + 1,
      id: p.id,
      nom: p.nom.replace(/\s+/g, " ").trim(),
      reference: p.reference,
      brandName,
      brandLogoUri,
      imgDataUri,
      descriptionHtml: formatDescriptionHtml(p.description),
    });
  }

  const totalPages = productData.length + 1; // 1 couverture + N fiches produits
  const pad2 = (n) => String(n).padStart(2, "0");

  console.log("3/5 Génération de la maquette HTML/CSS haute précision...");

  const coverHtml = `
    <section class="page cover-page">
      <div class="cover-spine">
        <div class="cover-spine-accent"></div>
      </div>

      <div class="cover-inner">
        <header class="cover-top">
          <div class="cover-logo-box">
            ${companyLogoDataUri ? `<img src="${companyLogoDataUri}" alt="Randz Medical" class="cover-logo" />` : `<span class="cover-logo-text">RANDZ MEDICAL</span>`}
          </div>
          <div class="cover-edition">
            <span class="cover-edition-tag">CATALOGUE OFFICIEL</span>
            <span class="cover-edition-year">ÉDITION 2026</span>
          </div>
        </header>

        <main class="cover-hero">
          <div class="cover-eyebrow">GAMME DENTAIRE PROFESSIONNELLE</div>
          <h1 class="cover-title">Petit<br/>Équipement</h1>
          <div class="cover-accent-rule"></div>
          <p class="cover-subtitle">
            Sélection de dispositifs et d'équipements médico-dentaires de haute précision pour les cabinets dentaires, cliniques et laboratoires en Tunisie.
          </p>

          <div class="cover-metrics">
            <div class="cover-metric-card">
              <span class="cover-metric-num">${productData.length}</span>
              <span class="cover-metric-label">Équipements référencés</span>
            </div>
            <div class="cover-metric-card">
              <span class="cover-metric-num">1 : 1</span>
              <span class="cover-metric-label">Fiche dédiée par produit</span>
            </div>
            <div class="cover-metric-card">
              <span class="cover-metric-num">100%</span>
              <span class="cover-metric-label">Marques certifiées</span>
            </div>
          </div>

          <div class="cover-pillars">
            <div class="pillar-item"><span class="pillar-dot"></span>Endodontie &amp; Apex</div>
            <div class="pillar-item"><span class="pillar-dot"></span>Implantologie &amp; Chirurgie</div>
            <div class="pillar-item"><span class="pillar-dot"></span>Imagerie &amp; Scanners 3D</div>
            <div class="pillar-item"><span class="pillar-dot"></span>Prophylaxie &amp; Détartrage</div>
            <div class="pillar-item"><span class="pillar-dot"></span>Photopolymérisation</div>
            <div class="pillar-item"><span class="pillar-dot"></span>Stérilisation &amp; Optique</div>
          </div>
        </main>

        <footer class="cover-footer">
          <div class="cover-contact-grid">
            <div class="cover-contact-col">
              <div class="contact-label">SIÈGE SOCIAL</div>
              <div class="contact-val">23 Rue Salem Harzallah, Imm. Echafai 2<sup>ème</sup> étage<br/>3000 Sfax, Tunisie</div>
            </div>
            <div class="cover-contact-col">
              <div class="contact-label">SERVICE COMMERCIAL</div>
              <div class="contact-val">Tél. : +216 28 11 31 31<br/>E-mail : randzmedical@outlook.com</div>
            </div>
            <div class="cover-contact-col">
              <div class="contact-label">PORTAIL EN LIGNE</div>
              <div class="contact-val">https://randzmedical.com<br/>Catalogue professionnel interactif</div>
            </div>
          </div>
        </footer>
      </div>
    </section>
  `;

  const pagesHtml = productData
    .map((item) => {
      const pageNum = item.index + 1;
      const titleClass = getTitleSizeClass(item.nom);

      const brandHtml = item.brandName
        ? `
          <div class="meta-brand">
            ${item.brandLogoUri ? `<img src="${item.brandLogoUri}" alt="${escapeHtml(item.brandName)}" class="brand-logo" />` : ""}
            <span class="brand-text">${escapeHtml(item.brandName)}</span>
          </div>
        `
        : `<div class="meta-brand"><span class="brand-text">ÉQUIPEMENT DENTAIRE</span></div>`;

      const visualHtml = item.imgDataUri
        ? `<img src="${item.imgDataUri}" alt="${escapeHtml(item.nom)}" class="product-img" />`
        : `
          <div class="no-image-box">
            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#2196D2" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="3"/>
              <circle cx="8.5" cy="8.5" r="1.5"/>
              <path d="M21 15l-5-5L5 21"/>
            </svg>
            <div class="no-image-title">Visuel produit en cours d'actualisation</div>
          </div>
        `;

      return `
        <section class="page product-page">
          <div class="page-top-bar">
            <div class="top-bar-left">
              <span class="top-dot"></span>
              <span>CATALOGUE DENTAIRE &nbsp;·&nbsp; PETIT ÉQUIPEMENT</span>
            </div>
            <div class="top-bar-right">
              <span>FICHE N° ${pad2(item.index)} / ${pad2(productData.length)}</span>
            </div>
          </div>

          <header class="product-header">
            <div class="product-meta-row">
              ${brandHtml}
            </div>
            <h1 class="product-title ${titleClass}">${escapeHtml(item.nom)}</h1>
            <div class="title-rule">
              <span class="title-rule-accent"></span>
            </div>
          </header>

          <div class="product-visual-stage">
            <div class="visual-frame">
              ${visualHtml}
            </div>
          </div>

          <div class="product-description-box">
            <div class="desc-header">
              <span class="desc-header-icon"></span>
              <span>DESCRIPTION &amp; INFORMATIONS PRODUIT</span>
            </div>
            <div class="desc-body">
              ${item.descriptionHtml}
            </div>
          </div>

          <footer class="page-footer">
            <div class="footer-left">
              ${companyLogoDataUri ? `<img src="${companyLogoDataUri}" alt="Randz Medical" class="footer-logo" />` : ""}
              <span class="footer-brand">Randz Medical</span>
              <span class="footer-sep">|</span>
              <span class="footer-web">randzmedical.com</span>
            </div>
            <div class="footer-right">
              <span class="page-label">Page</span>
              <span class="page-current">${pad2(pageNum)}</span>
              <span class="page-total">/ ${pad2(totalPages)}</span>
            </div>
          </footer>
        </section>
      `;
    })
    .join("\n");

  const fullHtml = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Catalogue Petit Équipement — Randz Medical</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Sora:wght@600;700;800&display=swap" rel="stylesheet" />
  <style>
    :root {
      --navy: #0C2340;
      --deep-blue: #12235B;
      --medical-blue: #2196D2;
      --white: #FFFFFF;
      --light-gray: #F4F6F8;
      --border: #E2E8F0;
      --text-main: #1E293B;
      --text-muted: #64748B;
    }

    @page {
      size: A4 portrait;
      margin: 0;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      width: 210mm;
      background: var(--white);
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: var(--text-main);
    }

    .page {
      width: 210mm;
      height: 297mm;
      background: var(--white);
      position: relative;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }

    .page:last-child {
      page-break-after: auto;
      break-after: auto;
    }

    /* ── COUVERTURE ─────────────────────────────────────────────────────── */
    .cover-page {
      display: flex;
      flex-direction: row;
    }

    .cover-spine {
      width: 11mm;
      height: 297mm;
      background: var(--navy);
      position: relative;
      flex-shrink: 0;
    }

    .cover-spine-accent {
      position: absolute;
      right: 0;
      top: 0;
      width: 2.2mm;
      height: 297mm;
      background: var(--medical-blue);
    }

    .cover-inner {
      flex: 1;
      height: 297mm;
      padding: 20mm 20mm 16mm 18mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }

    .cover-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 8mm;
      border-bottom: 1px solid var(--border);
    }

    .cover-logo {
      height: 22mm;
      width: auto;
      object-fit: contain;
    }

    .cover-logo-text {
      font-family: 'Sora', sans-serif;
      font-size: 20pt;
      font-weight: 800;
      color: var(--navy);
    }

    .cover-edition {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 2px;
    }

    .cover-edition-tag {
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.16em;
      color: var(--medical-blue);
    }

    .cover-edition-year {
      font-family: 'Sora', sans-serif;
      font-size: 13pt;
      font-weight: 700;
      color: var(--navy);
    }

    .cover-hero {
      padding: 12mm 0;
    }

    .cover-eyebrow {
      font-size: 10pt;
      font-weight: 700;
      letter-spacing: 0.2em;
      color: var(--medical-blue);
      margin-bottom: 5mm;
    }

    .cover-title {
      font-family: 'Sora', sans-serif;
      font-size: 46pt;
      font-weight: 800;
      line-height: 1.06;
      color: var(--navy);
      letter-spacing: -0.02em;
      margin-bottom: 7mm;
    }

    .cover-accent-rule {
      width: 28mm;
      height: 1.2mm;
      background: var(--medical-blue);
      margin-bottom: 7mm;
    }

    .cover-subtitle {
      font-size: 12pt;
      line-height: 1.65;
      color: #475569;
      max-width: 145mm;
      margin-bottom: 14mm;
    }

    .cover-metrics {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 5mm;
      margin-bottom: 14mm;
    }

    .cover-metric-card {
      background: var(--light-gray);
      border: 1px solid var(--border);
      border-top: 2.5px solid var(--deep-blue);
      border-radius: 6px;
      padding: 5mm 4.5mm;
      display: flex;
      flex-direction: column;
      gap: 1.5mm;
    }

    .cover-metric-num {
      font-family: 'Sora', sans-serif;
      font-size: 20pt;
      font-weight: 800;
      color: var(--navy);
      line-height: 1;
    }

    .cover-metric-label {
      font-size: 8.5pt;
      font-weight: 500;
      color: var(--text-muted);
    }

    .cover-pillars {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 3mm 8mm;
      padding: 6mm 7mm;
      background: var(--white);
      border: 1px solid var(--border);
      border-left: 3px solid var(--medical-blue);
      border-radius: 6px;
    }

    .pillar-item {
      display: flex;
      align-items: center;
      gap: 2.5mm;
      font-size: 9.5pt;
      font-weight: 600;
      color: var(--deep-blue);
    }

    .pillar-dot {
      width: 5px;
      height: 5px;
      border-radius: 1px;
      background: var(--medical-blue);
      flex-shrink: 0;
    }

    .cover-footer {
      background: var(--light-gray);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 5.5mm 6.5mm;
    }

    .cover-contact-grid {
      display: grid;
      grid-template-columns: 1.25fr 1.25fr 0.9fr;
      gap: 4mm;
    }

    .contact-label {
      font-size: 7.5pt;
      font-weight: 700;
      letter-spacing: 0.12em;
      color: var(--medical-blue);
      margin-bottom: 1.5mm;
    }

    .contact-val {
      font-size: 8.1pt;
      line-height: 1.5;
      color: var(--navy);
      font-weight: 500;
    }

    /* ── PAGES PRODUITS ─────────────────────────────────────────────────── */
    .product-page {
      padding: 13mm 17mm 12mm 17mm;
      display: flex;
      flex-direction: column;
    }

    .page-top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 2.8mm;
      border-bottom: 0.75pt solid var(--border);
      margin-bottom: 5mm;
      font-size: 7.5pt;
      font-weight: 600;
      letter-spacing: 0.12em;
      color: var(--text-muted);
      flex-shrink: 0;
    }

    .top-bar-left {
      display: flex;
      align-items: center;
      gap: 2mm;
    }

    .top-dot {
      width: 6px;
      height: 6px;
      background: var(--medical-blue);
      border-radius: 1px;
      display: inline-block;
    }

    .top-bar-right {
      color: var(--deep-blue);
      font-weight: 700;
    }

    /* Titre & Marque */
    .product-header {
      flex-shrink: 0;
      margin-bottom: 5mm;
    }

    .product-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4mm;
      margin-bottom: 3mm;
    }

    .meta-brand {
      display: inline-flex;
      align-items: center;
      gap: 2.5mm;
      background: var(--light-gray);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 1.4mm 3.2mm;
      min-height: 7.5mm;
    }

    .brand-logo {
      height: 5mm;
      max-width: 24mm;
      width: auto;
      object-fit: contain;
    }

    .brand-text {
      font-family: 'Sora', sans-serif;
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: var(--deep-blue);
      text-transform: uppercase;
    }

    .product-title {
      font-family: 'Sora', sans-serif;
      font-weight: 700;
      color: var(--navy);
      line-height: 1.18;
      letter-spacing: -0.015em;
      margin-bottom: 3.5mm;
    }

    .title-lg { font-size: 19pt; }
    .title-md { font-size: 17pt; }
    .title-sm { font-size: 15.5pt; }
    .title-xs { font-size: 14pt; }

    .title-rule {
      width: 100%;
      height: 1px;
      background: var(--border);
      position: relative;
    }

    .title-rule-accent {
      position: absolute;
      left: 0;
      top: -0.75px;
      width: 22mm;
      height: 2.5px;
      background: var(--medical-blue);
    }

    /* Zone Image */
    .product-visual-stage {
      height: 118mm;
      flex-shrink: 0;
      margin-bottom: 5.5mm;
      background: var(--light-gray);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 3.5mm;
      display: flex;
    }

    .visual-frame {
      width: 100%;
      height: 100%;
      background: var(--white);
      border: 1px solid #EDF2F7;
      border-radius: 5px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 4mm;
      overflow: hidden;
    }

    .product-img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }

    .no-image-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 2.5mm;
      color: var(--text-muted);
    }

    .no-image-title {
      font-size: 10pt;
      font-weight: 600;
      color: var(--navy);
    }

    /* Zone Description */
    .product-description-box {
      background: var(--light-gray);
      border: 1px solid var(--border);
      border-left: 3.5px solid var(--medical-blue);
      border-radius: 6px;
      padding: 4.5mm 5.5mm 5mm 5.5mm;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .desc-header {
      display: flex;
      align-items: center;
      gap: 2mm;
      font-family: 'Sora', sans-serif;
      font-size: 8pt;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: var(--deep-blue);
      padding-bottom: 2.5mm;
      margin-bottom: 3mm;
      border-bottom: 1px solid var(--border);
      flex-shrink: 0;
    }

    .desc-header-icon {
      width: 3px;
      height: 10px;
      background: var(--medical-blue);
      border-radius: 1px;
    }

    .desc-body {
      font-size: 9.2pt;
      line-height: 1.52;
      color: var(--text-main);
      display: flex;
      flex-direction: column;
      gap: 2.6mm;
      text-align: justify;
    }

    .desc-strong {
      font-weight: 700;
      color: var(--navy);
    }

    .desc-em {
      font-style: italic;
      color: #334155;
    }

    .desc-brand {
      font-weight: 600;
      color: var(--deep-blue);
    }

    .desc-audience {
      font-weight: 600;
      color: var(--navy);
    }

    .desc-notice {
      font-weight: 600;
      color: var(--deep-blue);
    }

    /* Pied de page */
    .page-footer {
      flex-shrink: 0;
      margin-top: auto;
      padding-top: 2.8mm;
      border-top: 0.75pt solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .footer-left {
      display: flex;
      align-items: center;
      gap: 2.5mm;
    }

    .footer-logo {
      height: 5.5mm;
      width: auto;
      object-fit: contain;
    }

    .footer-brand {
      font-family: 'Sora', sans-serif;
      font-size: 8.5pt;
      font-weight: 700;
      color: var(--navy);
    }

    .footer-sep {
      color: #CBD5E1;
      font-size: 8.5pt;
    }

    .footer-web {
      font-size: 8pt;
      font-weight: 500;
      color: var(--medical-blue);
    }

    .footer-right {
      display: flex;
      align-items: baseline;
      gap: 1.2mm;
      font-variant-numeric: tabular-nums;
    }

    .page-label {
      font-size: 7.5pt;
      font-weight: 600;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }

    .page-current {
      font-family: 'Sora', sans-serif;
      font-size: 9.5pt;
      font-weight: 700;
      color: var(--navy);
    }

    .page-total {
      font-size: 8pt;
      color: var(--text-muted);
    }
  </style>
</head>
<body>
  ${coverHtml}
  ${pagesHtml}
</body>
</html>`;

  const htmlDebugPath = path.join(CACHE_DIR, "catalogue-preview.html");
  fs.writeFileSync(htmlDebugPath, fullHtml, "utf8");

  console.log("4/5 Rendu PDF via Chromium headless & contrôle de non-débordement...");
  const chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const browser = await chromium.launch({
    headless: true,
    ...(fs.existsSync(chromePath) ? { executablePath: chromePath } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });

  await page.setContent(fullHtml, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);

  // Vérification stricte de débordement sur chaque page
  const checks = await page.evaluate(() => {
    const pages = Array.from(document.querySelectorAll(".page"));
    const issues = [];
    pages.forEach((p, idx) => {
      const desc = p.querySelector(".product-description-box");
      if (desc && desc.scrollHeight > desc.clientHeight + 2) {
        const title = p.querySelector(".product-title")?.textContent || `Page ${idx + 1}`;
        issues.push({
          page: idx + 1,
          title,
          type: "DESCRIPTION_OVERFLOW",
          scrollHeight: desc.scrollHeight,
          clientHeight: desc.clientHeight,
        });
      }
      if (p.scrollHeight > p.clientHeight + 2) {
        const title = p.querySelector(".product-title")?.textContent || `Page ${idx + 1}`;
        issues.push({
          page: idx + 1,
          title,
          type: "PAGE_OVERFLOW",
          scrollHeight: p.scrollHeight,
          clientHeight: p.clientHeight,
        });
      }
      const imgs = Array.from(p.querySelectorAll("img"));
      for (const img of imgs) {
        if (!img.complete || img.naturalWidth === 0) {
          issues.push({
            page: idx + 1,
            type: "BROKEN_IMAGE",
            alt: img.alt,
          });
        }
      }
    });
    return { totalPages: pages.length, issues };
  });

  console.log(`   → Pages générées : ${checks.totalPages} (1 couverture + ${productData.length} fiches produits)`);
  if (checks.issues.length > 0) {
    console.warn("   ⚠️ Anomalies détectées :", JSON.stringify(checks.issues, null, 2));
  } else {
    console.log("   ✅ Contrôle qualité : 0 débordement de texte, 0 image cassée !");
  }

  console.log("5/5 Exportation du fichier PDF final...");
  await page.pdf({
    path: OUTPUT_PDF,
    format: "A4",
    printBackground: true,
    margin: { top: "0", right: "0", bottom: "0", left: "0" },
  });

  // Captures d'aperçu pour inspection visuelle
  const previewIndices = [0, 1, 2, productData.findIndex((p) => !p.imgDataUri) + 1].filter((i) => i >= 0);
  const pageLocators = page.locator(".page");
  for (const idx of previewIndices) {
    await pageLocators.nth(idx).screenshot({ path: path.join(CACHE_DIR, `preview_page_${idx + 1}.png`) });
  }

  await browser.close();
  const stats = fs.statSync(OUTPUT_PDF);
  console.log(`\n🎉 Catalogue généré avec succès : ${OUTPUT_PDF}`);
  console.log(`   Taille : ${(stats.size / (1024 * 1024)).toFixed(2)} Mo | Pages : ${checks.totalPages}`);
}

main().catch((err) => {
  console.error("❌ Erreur lors de la génération :", err);
  process.exit(1);
});
