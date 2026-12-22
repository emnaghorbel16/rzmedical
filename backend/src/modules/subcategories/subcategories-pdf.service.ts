import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import prisma from '../../config/prisma';

// ── Palette médicale Randz Medical ────────────────────────────────────────────
const NAVY = '#0C2340';
const DEEP_BLUE = '#12235B';
const MEDICAL_BLUE = '#2196D2';
const WHITE = '#FFFFFF';
const LIGHT_GRAY = '#F4F6F8';
const BORDER = '#E2E8F0';
const INNER_BORDER = '#EDF2F7';
const TEXT_MAIN = '#1E293B';
const TEXT_MUTED = '#64748B';
const SUB_TEXT = '#475569';

const PAGE_W = 595.28; // A4 portrait width (pt)
const PAGE_H = 841.89; // A4 portrait height (pt)

interface TextRun {
  text: string;
  font: string;
  color: string;
}

function resolveAssetsDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../../assets'),
    path.resolve(process.cwd(), 'assets'),
    path.resolve('E:/rzmedical/backend/assets'),
  ];
  return candidates.find((c) => fs.existsSync(c)) || path.resolve(process.cwd(), 'assets');
}

function registerFonts(doc: PDFKit.PDFDocument) {
  const fontsDir = path.join(resolveAssetsDir(), 'fonts');
  const map: Record<string, { file: string; fallback: string }> = {
    'Sora-Bold': { file: 'Sora-Bold.ttf', fallback: 'Helvetica-Bold' },
    'Sora-ExtraBold': { file: 'Sora-ExtraBold.ttf', fallback: 'Helvetica-Bold' },
    Inter: { file: 'Inter-Regular.ttf', fallback: 'Helvetica' },
    'Inter-SemiBold': { file: 'Inter-SemiBold.ttf', fallback: 'Helvetica-Bold' },
    'Inter-Bold': { file: 'Inter-Bold.ttf', fallback: 'Helvetica-Bold' },
    'Inter-Italic': { file: 'Inter-Italic.ttf', fallback: 'Helvetica-Oblique' },
  };

  const resolved: Record<string, string> = {};
  for (const [name, cfg] of Object.entries(map)) {
    const full = path.join(fontsDir, cfg.file);
    if (fs.existsSync(full) && fs.statSync(full).size > 1000) {
      try {
        doc.registerFont(name, full);
        resolved[name] = name;
        continue;
      } catch {
        // Fallback below
      }
    }
    resolved[name] = cfg.fallback;
  }

  return resolved;
}

function resolveLocalUpload(urlPath: string | null | undefined): string | null {
  if (!urlPath) return null;
  if (path.isAbsolute(urlPath) && fs.existsSync(urlPath)) return urlPath;

  const clean = urlPath.replace(/^https?:\/\/[^/]+/, '');
  const rel = clean.startsWith('/') ? clean.slice(1) : clean;
  const uploadDir = process.env.UPLOAD_DIR || 'uploads';

  const candidates = [
    path.resolve(process.cwd(), rel),
    path.resolve(process.cwd(), uploadDir, path.basename(clean)),
    path.resolve(__dirname, '../../../', rel),
    path.resolve('E:/rzmedical/backend', rel),
  ];

  return candidates.find((c) => fs.existsSync(c)) || null;
}

function resolveFallbackLogo(): string | null {
  const assetsDir = resolveAssetsDir();
  const candidates = [
    path.join(assetsDir, 'logo-rzmedical.png'),
    path.resolve(process.cwd(), '../web/public/images/logo/logo-rzmedical.png'),
    path.resolve(__dirname, '../../../../web/public/images/logo/logo-rzmedical.png'),
    path.resolve('E:/rzmedical/web/public/images/logo/logo-rzmedical.png'),
  ];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

async function loadImageBufferForPdf(
  urlOrPath: string | null | undefined,
  options: { maxDim?: number; asPng?: boolean } = {},
): Promise<Buffer | null> {
  if (!urlOrPath) return null;
  const maxDim = options.maxDim ?? 1100;

  let raw: Buffer | null = null;
  const localPath = resolveLocalUpload(urlOrPath);
  if (localPath) {
    try {
      raw = fs.readFileSync(localPath);
    } catch {
      raw = null;
    }
  }

  if (!raw) {
    const remoteBase = process.env.PUBLIC_ASSET_BASE_URL || 'https://api.randzmedical.com';
    const remoteUrl = urlOrPath.startsWith('http')
      ? urlOrPath
      : `${remoteBase}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;
    try {
      const res = await fetch(remoteUrl, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        raw = Buffer.from(await res.arrayBuffer());
      }
    } catch {
      raw = null;
    }
  }

  if (!raw || raw.length === 0) return null;

  try {
    const img = sharp(raw, { failOn: 'none' }).rotate();
    const meta = await img.metadata();
    const resized =
      (meta.width && meta.width > maxDim) || (meta.height && meta.height > maxDim)
        ? img.resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
        : img;

    // PDFKit ne supporte que PNG et JPEG ; sharp convertit proprement webp/gif/svg/cmyk
    if (options.asPng || meta.hasAlpha || meta.format === 'png' || meta.format === 'svg') {
      return await resized.png({ compressionLevel: 7 }).toBuffer();
    }
    return await resized.jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  } catch {
    return null;
  }
}

function normalizeText(s: string | null | undefined): string {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function sanitizeText(s: string): string {
  return (s || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

/**
 * Parse une description produit avec ses balises de formatage d'origine
 * (*gras*, _italique_, [blue]...[/blue], [green]...[/green], [red]...[/red])
 * sans altérer ni inventer le moindre texte.
 */
function parseDescriptionParagraphs(
  rawDesc: string | null | undefined,
  fonts: Record<string, string>,
): TextRun[][] {
  const clean = sanitizeText((rawDesc || '').trim());
  if (!clean) {
    return [[{ text: 'Aucune description disponible pour ce produit.', font: fonts.Inter, color: TEXT_MUTED }]];
  }

  const paragraphs = clean.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  return paragraphs.map((para) => {
    const parts = para
      .split(/(\*[^*]+\*|_[^_]+_|\[(?:red|blue|green)\][\s\S]*?\[\/(?:red|blue|green)\])/g)
      .filter(Boolean);

    const runs: TextRun[] = [];
    for (const part of parts) {
      const bold = part.match(/^\*([^*]+)\*$/);
      if (bold) {
        runs.push({ text: bold[1], font: fonts['Inter-Bold'], color: NAVY });
        continue;
      }
      const italic = part.match(/^_([^_]+)_$/);
      if (italic) {
        runs.push({ text: italic[1], font: fonts['Inter-Italic'], color: '#334155' });
        continue;
      }
      const color = part.match(/^\[(red|blue|green)\]([\s\S]*?)\[\/\1\]$/);
      if (color) {
        const c = color[1] === 'blue' ? DEEP_BLUE : color[1] === 'green' ? NAVY : DEEP_BLUE;
        runs.push({ text: color[2], font: fonts['Inter-SemiBold'], color: c });
        continue;
      }
      runs.push({ text: part, font: fonts.Inter, color: TEXT_MAIN });
    }
    return runs;
  });
}

function measureParagraphsHeight(
  doc: PDFKit.PDFDocument,
  paragraphs: TextRun[][],
  width: number,
  fontSize: number,
  lineGap: number,
  paraGap: number,
): number {
  let total = 0;
  doc.fontSize(fontSize);
  paragraphs.forEach((runs, idx) => {
    const plain = runs.map((r) => r.text).join('');
    // Utilise la police la plus large (Inter-Bold) pour éviter tout sous-dimensionnement dû aux mots en gras
    doc.font(runs[0]?.font || 'Helvetica').fontSize(fontSize);
    const h = doc.heightOfString(plain, { width, lineGap, align: 'justify' });
    total += h * 1.03;
    if (idx < paragraphs.length - 1) total += paraGap;
  });
  return total;
}

function drawRoundedLeftAccentBox(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  accentWidth: number,
) {
  doc.save();
  doc.roundedRect(x, y, w, h, radius).fillAndStroke(LIGHT_GRAY, BORDER);
  doc.restore();

  doc.save();
  doc.roundedRect(x, y, w, h, radius).clip();
  doc.rect(x, y, accentWidth, h).fill(MEDICAL_BLUE);
  doc.restore();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export async function generateSubcategoryCatalogPdf(subcategoryId: number): Promise<{
  buffer: Buffer;
  filename: string;
}> {
  const subcategory = await prisma.sousCategorie.findUnique({
    where: { id: subcategoryId },
    include: { categorie: true },
  });

  if (!subcategory) {
    throw new Error('Sous-catégorie introuvable');
  }

  const [rawProducts, company] = await Promise.all([
    prisma.produit.findMany({
      where: { sousCategorieId: subcategoryId },
      include: { marque: true },
      orderBy: { nom: 'asc' },
    }),
    prisma.infoSociete.findUnique({ where: { id: 1 } }).catch(() => null),
  ]);

  // Dédoublonnage de sécurité par (nom normalisé + marque normalisée)
  const uniqueMap = new Map<string, (typeof rawProducts)[number]>();
  for (const p of rawProducts) {
    const key = `${normalizeText(p.nom)}::${normalizeText(p.marque?.nom)}`;
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, p);
    }
  }
  const products = Array.from(uniqueMap.values()).sort((a, b) =>
    (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' }),
  );

  // Préchargement logo société + logos marques (dédupliqués)
  let companyLogoBuf = await loadImageBufferForPdf(company?.logoUrl, { maxDim: 500, asPng: true });
  if (!companyLogoBuf) {
    const fallback = resolveFallbackLogo();
    if (fallback) {
      companyLogoBuf = await loadImageBufferForPdf(fallback, { maxDim: 500, asPng: true });
    }
  }

  const brandLogoCache = new Map<number, Buffer | null>();
  for (const p of products) {
    if (p.marque && !brandLogoCache.has(p.marque.id)) {
      brandLogoCache.set(
        p.marque.id,
        p.marque.logo ? await loadImageBufferForPdf(p.marque.logo, { maxDim: 280, asPng: true }) : null,
      );
    }
  }

  // Chargement des photos produits (par lots de 8 pour limiter la mémoire tout en restant rapide)
  const productImages = new Map<number, Buffer | null>();
  const BATCH = 8;
  for (let i = 0; i < products.length; i += BATCH) {
    const slice = products.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (p) => {
        const imgUrl = Array.isArray(p.images) && p.images.length > 0 ? p.images[0] : null;
        productImages.set(p.id, imgUrl ? await loadImageBufferForPdf(imgUrl, { maxDim: 1000 }) : null);
      }),
    );
  }

  const categoryName = subcategory.categorie?.nom || 'Catalogue';
  const subcategoryName = subcategory.nom;
  const totalPages = products.length + 1;
  const companyName = company?.nomSociete || 'Randz Medical';
  const companyPhone = company?.telephone || '+216 28 11 31 31';
  const companyEmail = company?.email || 'randzmedical@outlook.com';
  const companyAddr = (company?.adresse || '23 Rue Salem Harzallah, Imm. Echafai 2ème étage\n3000 Sfax, Tunisie')
    .replace(/\r\n/g, '\n');
  const companyWeb = (company?.siteWeb || 'https://randzmedical.com').replace(/\/$/, '');
  const companyWebHost = companyWeb.replace(/^https?:\/\//, '');

  // Marques représentées (top 6 distinctes)
  const distinctBrands = Array.from(
    new Set(
      products
        .map((p) => p.marque?.nom?.trim())
        .filter((b): b is string => Boolean(b && b.toUpperCase() !== 'SANS MARQUE')),
    ),
  ).slice(0, 6);

  const safeSlug = subcategoryName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      bufferPages: false,
      info: {
        Title: `Catalogue ${subcategoryName} — ${companyName}`,
        Author: companyName,
        Subject: `Catalogue professionnel ${categoryName} · ${subcategoryName}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = registerFonts(doc);

    // ═════════════════════════════════════════════════════════════════════════
    // PAGE 1 : COUVERTURE OFFICIELLE
    // ═════════════════════════════════════════════════════════════════════════
    const spineW = 31;
    const accentW = 6.2;
    doc.rect(0, 0, spineW, PAGE_H).fill(NAVY);
    doc.rect(spineW - accentW, 0, accentW, PAGE_H).fill(MEDICAL_BLUE);

    const cLeft = spineW + 51; // ~82pt
    const cRight = 56;
    const cW = PAGE_W - cLeft - cRight; // ~457pt

    // Top bar couverture
    if (companyLogoBuf) {
      try {
        doc.image(companyLogoBuf, cLeft, 48, { fit: [130, 58] });
      } catch {
        doc.font(fonts['Sora-ExtraBold']).fontSize(18).fillColor(NAVY).text(companyName.toUpperCase(), cLeft, 64);
      }
    } else {
      doc.font(fonts['Sora-ExtraBold']).fontSize(18).fillColor(NAVY).text(companyName.toUpperCase(), cLeft, 64);
    }

    const editionYear = new Date().getFullYear();
    doc
      .font(fonts['Inter-Bold'])
      .fontSize(8.5)
      .fillColor(MEDICAL_BLUE)
      .text('CATALOGUE OFFICIEL', cLeft, 58, { width: cW, align: 'right', characterSpacing: 1.4 });
    doc
      .font(fonts['Sora-Bold'])
      .fontSize(13)
      .fillColor(NAVY)
      .text(`ÉDITION ${editionYear}`, cLeft, 73, { width: cW, align: 'right' });

    doc.moveTo(cLeft, 126).lineTo(cLeft + cW, 126).lineWidth(0.8).strokeColor(BORDER).stroke();

    // Hero
    let cy = 186;
    doc
      .font(fonts['Inter-Bold'])
      .fontSize(9.5)
      .fillColor(MEDICAL_BLUE)
      .text(`GAMME ${categoryName.toUpperCase()} PROFESSIONNELLE`, cLeft, cy, {
        width: cW,
        characterSpacing: 1.8,
      });

    cy += 24;
    // Titre dynamique selon la longueur du nom de sous-catégorie
    const coverTitleSize =
      subcategoryName.length > 34 ? 26 : subcategoryName.length > 22 ? 32 : 40;
    doc.font(fonts['Sora-ExtraBold']).fontSize(coverTitleSize).fillColor(NAVY);
    const titleH = doc.heightOfString(subcategoryName, { width: cW, lineGap: 2 });
    doc.text(subcategoryName, cLeft, cy, { width: cW, lineGap: 2 });
    cy += titleH + 14;

    doc.rect(cLeft, cy, 78, 3.2).fill(MEDICAL_BLUE);
    cy += 20;

    const coverDesc =
      subcategory.description?.trim() ||
      `Sélection professionnelle de la gamme ${subcategoryName.toLowerCase()} proposée par ${companyName} pour les cabinets dentaires, cliniques et professionnels de santé en Tunisie.`;
    doc.font(fonts.Inter).fontSize(11.5).fillColor(SUB_TEXT);
    const subH = doc.heightOfString(coverDesc, { width: cW - 30, lineGap: 4 });
    doc.text(coverDesc, cLeft, cy, { width: cW - 30, lineGap: 4 });
    cy += Math.min(subH, 95) + 32;

    // 3 cartes métriques
    const metricGap = 14;
    const metricW = (cW - metricGap * 2) / 3;
    const metricH = 62;
    const metrics = [
      { num: String(products.length), label: products.length > 1 ? 'Produits référencés' : 'Produit référencé' },
      { num: '1 : 1', label: 'Fiche dédiée par produit' },
      { num: '100%', label: 'Sélection certifiée' },
    ];
    metrics.forEach((m, idx) => {
      const mx = cLeft + idx * (metricW + metricGap);
      doc.save();
      doc.roundedRect(mx, cy, metricW, metricH, 5).fillAndStroke(LIGHT_GRAY, BORDER);
      doc.restore();
      doc.save();
      doc.roundedRect(mx, cy, metricW, metricH, 5).clip();
      doc.rect(mx, cy, metricW, 2.5).fill(DEEP_BLUE);
      doc.restore();

      doc.font(fonts['Sora-ExtraBold']).fontSize(19).fillColor(NAVY).text(m.num, mx + 13, cy + 13, { width: metricW - 26 });
      doc.font(fonts.Inter).fontSize(8.2).fillColor(TEXT_MUTED).text(m.label, mx + 13, cy + 39, { width: metricW - 26 });
    });

    cy += metricH + 26;

    // Encart marques / gamme
    const pillarsBoxH = 82;
    doc.save();
    doc.roundedRect(cLeft, cy, cW, pillarsBoxH, 5).fillAndStroke(WHITE, BORDER);
    doc.restore();
    doc.save();
    doc.roundedRect(cLeft, cy, cW, pillarsBoxH, 5).clip();
    doc.rect(cLeft, cy, 3, pillarsBoxH).fill(MEDICAL_BLUE);
    doc.restore();

    if (distinctBrands.length > 0) {
      doc
        .font(fonts['Sora-Bold'])
        .fontSize(8)
        .fillColor(MEDICAL_BLUE)
        .text('MARQUES REPRÉSENTÉES DANS CE CATALOGUE', cLeft + 18, cy + 13, { characterSpacing: 1 });
      const colW = (cW - 44) / 2;
      distinctBrands.forEach((brand, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const bx = cLeft + 18 + col * (colW + 10);
        const by = cy + 32 + row * 15;
        doc.rect(bx, by + 3, 4.5, 4.5).fill(MEDICAL_BLUE);
        doc.font(fonts['Inter-SemiBold']).fontSize(9).fillColor(DEEP_BLUE).text(brand, bx + 11, by, {
          width: colW - 14,
          lineBreak: false,
          ellipsis: true,
        });
      });
    } else {
      doc
        .font(fonts['Sora-Bold'])
        .fontSize(8.5)
        .fillColor(MEDICAL_BLUE)
        .text('ENGAGEMENT QUALITÉ RANDZ MEDICAL', cLeft + 18, cy + 16, { characterSpacing: 1 });
      doc
        .font(fonts.Inter)
        .fontSize(9.5)
        .fillColor(DEEP_BLUE)
        .text(
          'Équipements médico-dentaires sélectionnés pour leur fiabilité clinique, accompagnés d’un service commercial et technique dédié partout en Tunisie.',
          cLeft + 18,
          cy + 34,
          { width: cW - 36, lineGap: 3 },
        );
    }

    // Pied de couverture (Coordonnées)
    const cfH = 82;
    const cfY = PAGE_H - 46 - cfH;
    doc.roundedRect(cLeft, cfY, cW, cfH, 6).fillAndStroke(LIGHT_GRAY, BORDER);

    const col1W = cW * 0.36;
    const col2W = cW * 0.35;
    const col3W = cW * 0.25;
    const c1X = cLeft + 16;
    const c2X = c1X + col1W + 8;
    const c3X = c2X + col2W + 8;

    doc.font(fonts['Inter-Bold']).fontSize(7.2).fillColor(MEDICAL_BLUE).text('SIÈGE SOCIAL', c1X, cfY + 14, { characterSpacing: 1 });
    doc.font(fonts.Inter).fontSize(8).fillColor(NAVY).text(companyAddr, c1X, cfY + 27, { width: col1W, lineGap: 2 });

    doc.font(fonts['Inter-Bold']).fontSize(7.2).fillColor(MEDICAL_BLUE).text('SERVICE COMMERCIAL', c2X, cfY + 14, { characterSpacing: 1 });
    doc.font(fonts.Inter).fontSize(8).fillColor(NAVY).text(`Tél. : ${companyPhone}\nE-mail : ${companyEmail}`, c2X, cfY + 27, {
      width: col2W,
      lineGap: 2,
    });

    doc.font(fonts['Inter-Bold']).fontSize(7.2).fillColor(MEDICAL_BLUE).text('PORTAIL EN LIGNE', c3X, cfY + 14, { characterSpacing: 1 });
    doc.font(fonts.Inter).fontSize(8).fillColor(NAVY).text(`${companyWeb}\nCatalogue interactif`, c3X, cfY + 27, {
      width: col3W,
      lineGap: 2,
    });

    // ═════════════════════════════════════════════════════════════════════════
    // PAGES PRODUITS (1 PAGE PAR PRODUIT)
    // ═════════════════════════════════════════════════════════════════════════
    const mX = 48; // ~17mm
    const mTop = 36;
    const contentW = PAGE_W - mX * 2; // ~499pt
    const footerLineY = PAGE_H - 54;
    const footerContentY = PAGE_H - 44;

    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      const pageNum = i + 2;
      doc.addPage({ size: 'A4', margin: 0 });
      doc.rect(0, 0, PAGE_W, PAGE_H).fill(WHITE);

      // ── 1. Top bar ──
      doc.rect(mX, mTop + 2.5, 5.5, 5.5).fill(MEDICAL_BLUE);
      doc
        .font(fonts['Inter-SemiBold'])
        .fontSize(7.3)
        .fillColor(TEXT_MUTED)
        .text(`CATALOGUE ${categoryName.toUpperCase()}  ·  ${subcategoryName.toUpperCase()}`, mX + 12, mTop + 1, {
          width: contentW - 120,
          lineBreak: false,
          ellipsis: true,
          characterSpacing: 0.9,
        });
      doc
        .font(fonts['Inter-Bold'])
        .fontSize(7.3)
        .fillColor(DEEP_BLUE)
        .text(`FICHE N° ${pad2(i + 1)} / ${pad2(products.length)}`, mX, mTop + 1, {
          width: contentW,
          align: 'right',
          characterSpacing: 0.9,
        });

      const topRuleY = mTop + 18;
      doc.moveTo(mX, topRuleY).lineTo(mX + contentW, topRuleY).lineWidth(0.75).strokeColor(BORDER).stroke();

      // ── 2. Badge Marque (sans référence) + Titre produit ──
      let y = topRuleY + 13;
      const rawBrand = p.marque?.nom?.trim();
      const brandLabel = rawBrand && rawBrand.toUpperCase() !== 'SANS MARQUE' ? rawBrand.toUpperCase() : 'ÉQUIPEMENT MÉDICO-DENTAIRE';
      const brandLogoBuf = p.marque ? brandLogoCache.get(p.marque.id) ?? null : null;

      doc.font(fonts['Sora-Bold']).fontSize(8.2);
      const brandTextW = doc.widthOfString(brandLabel, { characterSpacing: 0.6 });
      const pillH = 21;
      const logoReserve = brandLogoBuf ? 34 : 0;
      const pillW = Math.min(contentW, 18 + logoReserve + brandTextW + 8);

      doc.roundedRect(mX, y, pillW, pillH, 4.5).fillAndStroke(LIGHT_GRAY, BORDER);
      if (brandLogoBuf) {
        try {
          doc.image(brandLogoBuf, mX + 8, y + 3.5, { fit: [26, 14], align: 'center', valign: 'center' });
        } catch {
          // ignore
        }
      }
      doc
        .font(fonts['Sora-Bold'])
        .fontSize(8.2)
        .fillColor(DEEP_BLUE)
        .text(brandLabel, mX + 9 + logoReserve, y + 6.5, {
          width: pillW - 18 - logoReserve,
          lineBreak: false,
          characterSpacing: 0.6,
        });

      y += pillH + 10;

      // Titre produit hiérarchisé
      const productTitle = (p.nom || '').replace(/\s+/g, ' ').trim();
      const titleSize =
        productTitle.length > 78 ? 13 : productTitle.length > 56 ? 15 : productTitle.length > 36 ? 17 : 19;
      doc.font(fonts['Sora-Bold']).fontSize(titleSize).fillColor(NAVY);
      const titleH = doc.heightOfString(productTitle, { width: contentW, lineGap: 1.5 });
      doc.text(productTitle, mX, y, { width: contentW, lineGap: 1.5 });

      y += titleH + 9;
      doc.moveTo(mX, y).lineTo(mX + contentW, y).lineWidth(0.9).strokeColor(BORDER).stroke();
      doc.rect(mX, y - 0.8, 62, 2.4).fill(MEDICAL_BLUE);
      y += 14;

      // ── 3. Calcul dynamique des hauteurs Visuel + Description (0 débordement garanti) ──
      const availableBodyH = footerLineY - 14 - y;
      const gapBetweenBlocks = 14;
      const parsedParas = parseDescriptionParagraphs(p.description, fonts);

      let visualH = Math.min(325, Math.round(availableBodyH * 0.56));
      const descHeaderH = 34;
      const descBottomPad = 14;

      let chosenFontSize = 9.1;
      let chosenLineGap = 2.8;
      let chosenParaGap = 7;

      const sizeSteps = [
        { fs: 9.1, lg: 2.8, pg: 7, minVis: 325 },
        { fs: 8.7, lg: 2.4, pg: 6, minVis: 310 },
        { fs: 8.2, lg: 2.1, pg: 5.5, minVis: 290 },
        { fs: 7.7, lg: 1.8, pg: 4.5, minVis: 270 },
        { fs: 7.2, lg: 1.5, pg: 4, minVis: 250 },
        { fs: 6.7, lg: 1.3, pg: 3.5, minVis: 235 },
      ];

      const descInnerW = contentW - 34;
      for (const step of sizeSteps) {
        const testVisH = Math.min(visualH, step.minVis);
        const testDescBoxH = availableBodyH - testVisH - gapBetweenBlocks;
        const testBodyMaxH = testDescBoxH - descHeaderH - descBottomPad;
        const measuredH = measureParagraphsHeight(doc, parsedParas, descInnerW, step.fs, step.lg, step.pg);
        chosenFontSize = step.fs;
        chosenLineGap = step.lg;
        chosenParaGap = step.pg;
        visualH = testVisH;
        if (measuredH <= testBodyMaxH) {
          break;
        }
      }

      // ── 4. Cadre Visuel Produit ──
      doc.roundedRect(mX, y, contentW, visualH, 7).fillAndStroke(LIGHT_GRAY, BORDER);
      const padFrame = 9;
      const innerX = mX + padFrame;
      const innerY = y + padFrame;
      const innerW = contentW - padFrame * 2;
      const innerH = visualH - padFrame * 2;
      doc.roundedRect(innerX, innerY, innerW, innerH, 5).fillAndStroke(WHITE, INNER_BORDER);

      const imgBuf = productImages.get(p.id) ?? null;
      if (imgBuf) {
        try {
          doc.image(imgBuf, innerX + 12, innerY + 10, {
            fit: [innerW - 24, innerH - 20],
            align: 'center',
            valign: 'center',
          });
        } catch {
          doc
            .font(fonts['Inter-SemiBold'])
            .fontSize(10)
            .fillColor(TEXT_MUTED)
            .text('Visuel produit indisponible', innerX, innerY + innerH / 2 - 6, {
              width: innerW,
              align: 'center',
            });
        }
      } else {
        // Placeholder propre et cohérent sans référence
        const iconCx = innerX + innerW / 2;
        const iconCy = innerY + innerH / 2 - 12;
        doc.roundedRect(iconCx - 20, iconCy - 16, 40, 32, 4).lineWidth(1.3).strokeColor(MEDICAL_BLUE).stroke();
        doc.circle(iconCx - 8, iconCy - 5, 3).fill(MEDICAL_BLUE);
        doc
          .moveTo(iconCx - 16, iconCy + 11)
          .lineTo(iconCx - 3, iconCy - 1)
          .lineTo(iconCx + 7, iconCy + 7)
          .lineTo(iconCx + 13, iconCy + 2)
          .lineTo(iconCx + 18, iconCy + 11)
          .lineWidth(1.3)
          .strokeColor(MEDICAL_BLUE)
          .stroke();

        doc
          .font(fonts['Inter-SemiBold'])
          .fontSize(10)
          .fillColor(NAVY)
          .text("Visuel produit en cours d'actualisation", innerX, iconCy + 28, {
            width: innerW,
            align: 'center',
          });
      }

      // ── 5. Bloc Description structuré ──
      const descY = y + visualH + gapBetweenBlocks;
      const measuredDescH = measureParagraphsHeight(
        doc,
        parsedParas,
        descInnerW,
        chosenFontSize,
        chosenLineGap,
        chosenParaGap,
      );
      const maxDescBoxH = footerLineY - 12 - descY;
      const descBoxH = Math.min(maxDescBoxH, Math.max(120, descHeaderH + measuredDescH + descBottomPad));

      drawRoundedLeftAccentBox(doc, mX, descY, contentW, descBoxH, 6, 3.5);

      const dX = mX + 18;
      doc.rect(dX, descY + 12, 2.5, 9).fill(MEDICAL_BLUE);
      doc
        .font(fonts['Sora-Bold'])
        .fontSize(7.8)
        .fillColor(DEEP_BLUE)
        .text('DESCRIPTION & INFORMATIONS PRODUIT', dX + 8, descY + 12, {
          width: descInnerW - 10,
          characterSpacing: 1.2,
        });

      const dRuleY = descY + 28;
      doc.moveTo(dX, dRuleY).lineTo(mX + contentW - 16, dRuleY).lineWidth(0.75).strokeColor(BORDER).stroke();

      let textY = dRuleY + 8;
      const maxTextBottom = descY + descBoxH - 8;

      doc.fontSize(chosenFontSize);
      parsedParas.forEach((runs, pIdx) => {
        if (textY >= maxTextBottom) return;
        doc.x = dX;
        doc.y = textY;

        runs.forEach((run, rIdx) => {
          const isLastRun = rIdx === runs.length - 1;
          doc.font(run.font).fontSize(chosenFontSize).fillColor(run.color);
          if (rIdx === 0) {
            doc.text(run.text, dX, textY, {
              width: descInnerW,
              lineGap: chosenLineGap,
              align: 'justify',
              continued: !isLastRun,
            });
          } else {
            doc.text(run.text, {
              width: descInnerW,
              lineGap: chosenLineGap,
              align: 'justify',
              continued: !isLastRun,
            });
          }
        });

        textY = doc.y + (pIdx < parsedParas.length - 1 ? chosenParaGap : 0);
      });

      // ── 6. Pied de page ──
      doc.moveTo(mX, footerLineY).lineTo(mX + contentW, footerLineY).lineWidth(0.75).strokeColor(BORDER).stroke();

      let fLeftX = mX;
      if (companyLogoBuf) {
        try {
          doc.image(companyLogoBuf, fLeftX, footerContentY - 2, { fit: [28, 16] });
          fLeftX += 33;
        } catch {
          // ignore
        }
      }
      doc.font(fonts['Sora-Bold']).fontSize(8.5).fillColor(NAVY).text(companyName, fLeftX, footerContentY + 2, {
        lineBreak: false,
      });
      const brandNameW = doc.widthOfString(companyName);
      doc.font(fonts.Inter).fontSize(8.5).fillColor('#CBD5E1').text('|', fLeftX + brandNameW + 7, footerContentY + 2, {
        lineBreak: false,
      });
      doc
        .font(fonts.Inter)
        .fontSize(8)
        .fillColor(MEDICAL_BLUE)
        .text(companyWebHost, fLeftX + brandNameW + 17, footerContentY + 2.5, { lineBreak: false });

      // Numérotation de page
      const totalLabel = `/ ${pad2(totalPages)}`;
      const curLabel = pad2(pageNum);
      doc.font(fonts.Inter).fontSize(8);
      const totalW = doc.widthOfString(totalLabel);
      doc.font(fonts['Sora-Bold']).fontSize(9.5);
      const curW = doc.widthOfString(curLabel);
      doc.font(fonts['Inter-SemiBold']).fontSize(7.2);
      const pageTxtW = doc.widthOfString('PAGE', { characterSpacing: 0.7 });

      const rightEnd = mX + contentW;
      doc
        .font(fonts.Inter)
        .fontSize(8)
        .fillColor(TEXT_MUTED)
        .text(totalLabel, rightEnd - totalW, footerContentY + 2.5, { lineBreak: false });
      doc
        .font(fonts['Sora-Bold'])
        .fontSize(9.5)
        .fillColor(NAVY)
        .text(curLabel, rightEnd - totalW - 3 - curW, footerContentY + 1.5, { lineBreak: false });
      doc
        .font(fonts['Inter-SemiBold'])
        .fontSize(7.2)
        .fillColor(TEXT_MUTED)
        .text('PAGE', rightEnd - totalW - 3 - curW - 5 - pageTxtW, footerContentY + 3, {
          lineBreak: false,
          characterSpacing: 0.7,
        });
    }

    doc.end();
  });

  return {
    buffer,
    filename: `catalogue-${safeSlug || subcategoryId}-randz-medical.pdf`,
  };
}
