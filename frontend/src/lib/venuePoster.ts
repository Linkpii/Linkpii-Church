import QRCode from "qrcode";

// Builds the printable "Scan to check in" poster for a church's venue QR:
// Linkpii-branded header with the church's name, the QR code itself (rounded
// modules, Linkpii logo in the middle), three short steps, and a Powered-by
// footer. Drawn on a canvas at A4 proportions (1240 x 1754 = A4 at 150 dpi) so
// the same picture is shown on screen, downloaded as a PNG and printed.
//
// Scannability comes first: the code uses the highest error-correction level
// ("H", survives ~30% damage), the logo covers only ~4% of the code's area,
// the quiet zone is the full 4 modules, and the modules are dark ink on pure
// white — the decorative parts never touch the code's data.

export const POSTER_WIDTH = 1240;
export const POSTER_HEIGHT = 1754;

const INK = "#1f130f";
const GOLD = "#9b6308";
const GOLD_LIGHT = "#c98a14";
const GOLD_DEEP = "#7e5107";
const MUTED = "#78655e";
const BORDER = "#ebe3e0";
const CREAM = "#faf8f7";
const FONT = `"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

const LOGO_SRC = "/linkpii-logo.jpg";
const FOOTER_TEXT = "Powered by Linkpii  ·  linkpii.com  ·  0247 747 624";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Couldn't load ${src}`));
    img.src = src;
  });
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawLogoCircle(ctx: CanvasRenderingContext2D, logo: HTMLImageElement, cx: number, cy: number, r: number, ring: number) {
  // White ring, then the logo cropped to a circle.
  ctx.beginPath();
  ctx.arc(cx, cy, r + ring, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  const side = Math.min(logo.naturalWidth, logo.naturalHeight);
  const sx = (logo.naturalWidth - side) / 2;
  const sy = (logo.naturalHeight - side) / 2;
  ctx.drawImage(logo, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
}

// Shrinks the font until the text fits, then gives up and adds "…".
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, startSize: number, minSize: number, weight: string) {
  let size = startSize;
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (ctx.measureText(text).width > maxWidth && size > minSize) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${FONT}`;
  }
  let out = text;
  while (ctx.measureText(out).width > maxWidth && out.length > 1) out = out.slice(0, -1);
  return out === text ? text : `${out.trimEnd()}…`;
}

function drawSpaced(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, spacing: number) {
  // Canvas letterSpacing isn't available everywhere, so place letters by hand.
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (text.length - 1);
  let x = cx - total / 2;
  const align = ctx.textAlign;
  ctx.textAlign = "left";
  [...text].forEach((ch, i) => {
    ctx.fillText(ch, x, y);
    x += widths[i] + spacing;
  });
  ctx.textAlign = align;
}

type QrModules = { size: number; get(row: number, col: number): number };

function drawQr(ctx: CanvasRenderingContext2D, modules: QrModules, x0: number, y0: number, cell: number, logoRadius: number) {
  const n = modules.size;
  const quiet = 4;
  const cx = x0 + ((n + quiet * 2) * cell) / 2;
  const cy = y0 + ((n + quiet * 2) * cell) / 2;
  const isFinder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);

  ctx.fillStyle = INK;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!modules.get(r, c) || isFinder(r, c)) continue;
      const x = x0 + (c + quiet) * cell;
      const y = y0 + (r + quiet) * cell;
      // Leave the middle clear for the logo (error correction fills it back in).
      const mx = x + cell / 2 - cx;
      const my = y + cell / 2 - cy;
      if (Math.hypot(mx, my) < logoRadius + cell * 0.6) continue;
      roundedRectPath(ctx, x, y, cell, cell, cell * 0.28);
      ctx.fill();
    }
  }

  // The three position squares, drawn as clean rounded frames.
  const finder = (fr: number, fc: number) => {
    const x = x0 + (fc + quiet) * cell;
    const y = y0 + (fr + quiet) * cell;
    ctx.fillStyle = INK;
    roundedRectPath(ctx, x, y, cell * 7, cell * 7, cell * 1.6);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    roundedRectPath(ctx, x + cell, y + cell, cell * 5, cell * 5, cell * 1.0);
    ctx.fill();
    // Deep gold, not the lighter brand gold: scanners judge "dark" by brightness.
    ctx.fillStyle = GOLD_DEEP;
    roundedRectPath(ctx, x + cell * 2, y + cell * 2, cell * 3, cell * 3, cell * 0.8);
    ctx.fill();
  };
  finder(0, 0);
  finder(0, n - 7);
  finder(n - 7, 0);
}

export async function renderVenuePoster({ url, churchName }: { url: string; churchName: string }): Promise<HTMLCanvasElement> {
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas isn't available in this browser.");

  if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
  const logo = await loadImage(LOGO_SRC);

  // Page
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, W, H);

  // Header band
  const header = ctx.createLinearGradient(0, 0, W, 430);
  header.addColorStop(0, GOLD);
  header.addColorStop(1, GOLD_LIGHT);
  ctx.fillStyle = header;
  ctx.fillRect(0, 0, W, 440);
  // soft decorative circles
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  ctx.beginPath();
  ctx.arc(W - 120, 40, 230, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(110, 420, 170, 0, Math.PI * 2);
  ctx.fill();

  drawLogoCircle(ctx, logo, W / 2, 150, 84, 9);

  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `600 26px ${FONT}`;
  drawSpaced(ctx, "WELCOME TO", W / 2, 300, 7);

  ctx.fillStyle = "#ffffff";
  const fullName = churchName.trim() || "Our Church";
  const maxNameWidth = W - 180;
  ctx.font = `700 52px ${FONT}`;
  if (ctx.measureText(fullName).width <= maxNameWidth) {
    // Short enough: one line, as large as it fits.
    ctx.fillText(fitText(ctx, fullName, maxNameWidth, 70, 52, "700"), W / 2, 378);
  } else {
    // Long names: two lines, split at the space nearest the middle.
    const words = fullName.split(/\s+/);
    let best = 1;
    let bestGap = Infinity;
    for (let i = 1; i < words.length; i++) {
      const gap = Math.abs(words.slice(0, i).join(" ").length - words.slice(i).join(" ").length);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    }
    const lines = words.length > 1 ? [words.slice(0, best).join(" "), words.slice(best).join(" ")] : [fullName];
    lines.forEach((line, i) => {
      const text = fitText(ctx, line, maxNameWidth, 46, 30, "700");
      ctx.fillText(text, W / 2, 360 + i * 54);
    });
  }

  // Headline
  ctx.fillStyle = INK;
  ctx.font = `800 100px ${FONT}`;
  ctx.fillText("Scan to check in", W / 2, 590);
  ctx.fillStyle = MUTED;
  ctx.font = `400 34px ${FONT}`;
  ctx.fillText("Point your phone camera at the code — no app needed", W / 2, 650);

  // QR card
  const qr = QRCode.create(url, { errorCorrectionLevel: "H" });
  const modules = qr.modules as unknown as QrModules;
  const quiet = 4;
  const cell = Math.floor(700 / (modules.size + quiet * 2));
  const qrSide = cell * (modules.size + quiet * 2);
  const pad = 36;
  const cardSide = qrSide + pad * 2;
  const cardX = (W - cardSide) / 2;
  const cardY = 700;

  ctx.save();
  ctx.shadowColor = "rgba(31,19,15,0.16)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = "#ffffff";
  roundedRectPath(ctx, cardX, cardY, cardSide, cardSide, 52);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 4;
  ctx.strokeStyle = BORDER;
  roundedRectPath(ctx, cardX, cardY, cardSide, cardSide, 52);
  ctx.stroke();

  const qrX = cardX + pad;
  const qrY = cardY + pad;
  const logoRadius = (qrSide * 0.205) / 2;
  drawQr(ctx, modules, qrX, qrY, cell, logoRadius);
  drawLogoCircle(ctx, logo, qrX + qrSide / 2, qrY + qrSide / 2, logoRadius - 7, 7);

  // Steps
  const stepsY = cardY + cardSide + 90;
  const steps = ["Scan the code", "Allow location when asked", "You're checked in"];
  const colW = (W - 160) / 3;
  steps.forEach((label, i) => {
    const cx = 80 + colW * i + colW / 2;
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(cx, stepsY, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 32px ${FONT}`;
    ctx.fillText(String(i + 1), cx, stepsY + 11);
    ctx.fillStyle = INK;
    ctx.font = `600 29px ${FONT}`;
    ctx.fillText(label, cx, stepsY + 84);
  });

  // Footer
  const footerH = 112;
  ctx.fillStyle = INK;
  ctx.fillRect(0, H - footerH, W, footerH);
  ctx.fillStyle = CREAM;
  ctx.font = `500 30px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(FOOTER_TEXT, W / 2 + 28, H - footerH / 2 + 11);
  const textW = ctx.measureText(FOOTER_TEXT).width;
  drawLogoCircle(ctx, logo, W / 2 + 28 - textW / 2 - 40, H - footerH / 2, 21, 3);

  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't create the image."))), "image/png");
  });
}

// Prints just the poster (not the admin page around it) via a hidden frame.
export function printPoster(dataUrl: string) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>Venue check-in poster</title><style>
      @page { size: A4 portrait; margin: 0; }
      html, body { margin: 0; padding: 0; }
      img { display: block; width: 210mm; height: 297mm; }
    </style></head><body><img src="${dataUrl}" /></body></html>`
  );
  doc.close();
  const img = doc.querySelector("img");
  const go = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 2000);
  };
  if (img && !img.complete) img.onload = go;
  else go();
}
