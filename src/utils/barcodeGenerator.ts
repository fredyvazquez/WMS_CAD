/**
 * barcodeGenerator.ts
 * Generador puro de códigos de barras Code 128 (Subconjunto B) en SVG y maquetador de etiquetas
 * con el diseño corporativo oficial idéntico de "EDISON MAQUINARIA".
 * 
 * Diseñado para etiquetas térmicas (Zebra, Brother, Xprinter, TSC) y hojas autoadheribles.
 */

import { generateBatchZpl, downloadZplFile } from './zplGenerator';

// Patrones de barras Code 128 (ancho de cada barra y espacio, sumando 11 módulos por símbolo)
const CODE128_PATTERNS: string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112"
];

const START_CODE_B = 104;
const STOP_CODE = 106;

/**
 * Codifica una cadena de texto en una secuencia de anchos de módulo Code 128B
 */
export function encodeCode128B(text: string): string {
  if (!text) return '';

  const codes: number[] = [START_CODE_B];
  let checkSum = START_CODE_B;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - 32;
    if (code < 0 || code > 95) continue; // Solo caracteres imprimibles ASCII
    codes.push(code);
    checkSum += code * (i + 1);
  }

  const checkDigit = checkSum % 103;
  codes.push(checkDigit);
  codes.push(STOP_CODE);

  return codes.map(c => CODE128_PATTERNS[c] || '').join('');
}

/**
 * Genera el elemento SVG del código de barras Code 128
 */
export function generateBarcodeSvg(
  text: string, 
  options: {
    height?: number;
    moduleWidth?: number;
    showText?: boolean;
    quietZone?: number;
  } = {}
): string {
  const height = options.height || 48;
  const moduleWidth = options.moduleWidth || 2;
  const showText = options.showText ?? false; // Por defecto falso para que el texto grande vaya abajo
  const quietZone = options.quietZone ?? 6;

  const pattern = encodeCode128B(text);
  if (!pattern) return '';

  let totalModules = 0;
  for (let i = 0; i < pattern.length; i++) {
    totalModules += parseInt(pattern[i], 10);
  }

  const totalWidth = (totalModules + quietZone * 2) * moduleWidth;
  const svgHeight = showText ? height + 18 : height;

  let currentX = quietZone * moduleWidth;
  let rects = '';

  for (let i = 0; i < pattern.length; i++) {
    const width = parseInt(pattern[i], 10) * moduleWidth;
    const isBar = i % 2 === 0;
    if (isBar) {
      rects += `<rect x="${currentX}" y="0" width="${width}" height="${height}" fill="#000000" />`;
    }
    currentX += width;
  }

  const textElement = showText
    ? `<text x="${totalWidth / 2}" y="${height + 14}" text-anchor="middle" font-family="'Arial Black', Arial, sans-serif" font-size="14" font-weight="900" fill="#000000">${text}</text>`
    : '';

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${svgHeight}" width="${totalWidth}" height="${svgHeight}" style="display:block; max-width:100%; height:auto;">
      <rect width="100%" height="100%" fill="#ffffff" />
      ${rects}
      ${textElement}
    </svg>
  `.trim();
}

/**
 * Logotipo corporativo idéntico "EDISON | MAQUINARIA" generado en SVG vectorial
 */
export const EDISON_LOGO_SVG = `
  <div class="edison-brand-header">
    <span class="brand-edis">EDIS</span>
    <span class="brand-gear-box">
      <svg class="brand-gear-icon" viewBox="0 0 24 24" width="16" height="16">
        <circle cx="12" cy="12" r="3.2" fill="#b92d3a" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" fill="#182052" />
      </svg>
    </span>
    <span class="brand-n">N</span>
    <span class="brand-pipe">|</span>
    <span class="brand-maq">MAQUINARIA</span>
  </div>
`.trim();

export interface LabelItem {
  barcodeLocation: string;
  codeText?: string;
  description?: string;
  branchName?: string;
  rackName?: string;
  row?: number;
  col?: number;
  articleId?: string | null;
  articleDescription?: string | null;
  isHeader?: boolean;
}

/**
 * Renderiza el HTML de una etiqueta individual con el diseño idéntico del modelo Edison Maquinaria
 */
export function renderEdisonLabelHtml(item: LabelItem): string {
  // Código a codificar en el código de barras y texto a imprimir abajo
  const barcodeValue = item.barcodeLocation || item.articleId || 'N/A';
  const displayCode = item.codeText || item.articleId || item.barcodeLocation;

  // Descripción de la etiqueta
  let displayDesc = item.description;
  if (!displayDesc) {
    if (item.articleDescription) {
      displayDesc = item.articleDescription;
    } else if (item.isHeader && item.rackName) {
      displayDesc = `CABECERA DE RACK ${item.rackName} • ${item.branchName || 'ALMACÉN GENERAL'}`;
    } else if (item.rackName && item.row && item.col) {
      displayDesc = `UBICACIÓN ${item.rackName} • NIVEL ${item.row} • SECCIÓN ${item.col}${item.branchName ? ` • ${item.branchName}` : ''}`;
    } else {
      displayDesc = item.barcodeLocation;
    }
  }

  // Generar barras SVG nítidas sin texto inferior incrustado (para que el texto grande vaya abajo en tipografía exacta)
  const barcodeSvg = generateBarcodeSvg(barcodeValue, { 
    height: 48, 
    moduleWidth: 2, 
    showText: false, 
    quietZone: 4 
  });

  return `
    <div class="edison-label-card">
      ${EDISON_LOGO_SVG}
      <div class="edison-divider"></div>
      <div class="edison-description" title="${displayDesc}">
        ${displayDesc}
      </div>
      <div class="edison-barcode-wrap">
        ${barcodeSvg}
      </div>
      <div class="edison-code-value">
        ${displayCode}
      </div>
    </div>
  `;
}

/**
 * Abre la ventana del navegador para imprimir una o varias etiquetas con el diseño idéntico Edison Maquinaria
 */
export function printLocationLabels(labels: LabelItem[]): void {
  if (!labels || labels.length === 0) return;

  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) {
    alert('Permite las ventanas emergentes en el navegador para imprimir etiquetas.');
    return;
  }

  const labelsHtml = labels.map(l => renderEdisonLabelHtml(l)).join('');
  const zplData = generateBatchZpl(labels);

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="es">
      <head>
        <meta charset="UTF-8">
        <title>Etiquetas Edison Maquinaria - ${labels.length} etiqueta(s)</title>
        <style>
          @page {
            size: auto;
            margin: 4mm;
          }
          * {
            box-sizing: border-box;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            margin: 0;
            padding: 12px;
            background: #f8fafc;
            color: #0f172a;
          }

          /* Barra superior interactiva de impresión */
          .print-toolbar {
            background: #0f172a;
            color: #ffffff;
            padding: 12px 16px;
            border-radius: 8px;
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
          }
          .toolbar-info {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 13px;
            font-weight: 600;
          }
          .badge-count {
            background: #2563eb;
            color: #fff;
            padding: 2px 8px;
            border-radius: 12px;
            font-size: 12px;
            font-weight: bold;
          }
          .btn-print {
            background: #2563eb;
            color: #ffffff;
            padding: 8px 18px;
            border: none;
            border-radius: 6px;
            font-weight: bold;
            font-size: 14px;
            cursor: pointer;
            transition: all 0.2s;
            box-shadow: 0 2px 6px rgba(37,99,235,0.4);
          }
          .btn-print:hover {
            background: #1d4ed8;
          }
          .btn-zpl {
            background: #059669;
            color: #ffffff;
            padding: 8px 18px;
            border: none;
            border-radius: 6px;
            font-weight: bold;
            font-size: 14px;
            cursor: pointer;
            transition: all 0.2s;
            margin-left: 8px;
            box-shadow: 0 2px 6px rgba(5,150,105,0.4);
          }
          .btn-zpl:hover {
            background: #047857;
          }

          /* Contenedor responsivo en cuadrícula para hojas y continuo para rollos */
          .labels-container {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            justify-content: flex-start;
          }

          /* Tarjeta de Etiqueta Idéntica al Modelo Edison Maquinaria */
          .edison-label-card {
            width: 95mm;
            min-height: 46mm;
            max-height: 52mm;
            background: #ffffff;
            border: 1px dashed #cbd5e1;
            border-radius: 4px;
            padding: 8px 12px 10px 12px;
            display: flex;
            flex-direction: column;
            justify-content: flex-start;
            align-items: flex-start;
            text-align: left;
            page-break-inside: avoid;
            break-inside: avoid;
          }

          /* Encabezado con logotipo */
          .edison-brand-header {
            display: inline-flex;
            align-items: center;
            font-size: 17px;
            font-weight: 900;
            color: #182052;
            letter-spacing: -0.3px;
            line-height: 1;
            margin-top: 1px;
          }
          .brand-edis {
            color: #182052;
            font-weight: 900;
            font-size: 17px;
          }
          .brand-gear-box {
            display: inline-flex;
            align-items: center;
            margin: 0 1px;
          }
          .brand-gear-icon {
            display: block;
          }
          .brand-n {
            color: #182052;
            font-weight: 900;
            font-size: 17px;
          }
          .brand-pipe {
            color: #182052;
            font-weight: 300;
            font-size: 18px;
            margin: 0 6px 0 5px;
          }
          .brand-maq {
            color: #b92d3a;
            font-weight: 700;
            font-size: 11.5px;
            letter-spacing: 2.2px;
            text-transform: uppercase;
            vertical-align: 0.5px;
          }

          /* Línea divisoria tenue */
          .edison-divider {
            width: 100%;
            height: 1px;
            background-color: #d1d5db;
            margin-top: 5px;
            margin-bottom: 7px;
          }

          /* Descripción del producto o ubicación */
          .edison-description {
            font-size: 13.5px;
            font-weight: 600;
            color: #1e293b;
            text-transform: uppercase;
            line-height: 1.25;
            margin-bottom: 6px;
            word-break: break-word;
            max-width: 100%;
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            overflow: hidden;
          }

          /* Contenedor del código de barras */
          .edison-barcode-wrap {
            width: 100%;
            display: flex;
            justify-content: flex-start;
            margin-bottom: 3px;
            overflow: hidden;
          }
          .edison-barcode-wrap svg {
            max-width: 100%;
            height: 46px;
          }

          /* Clave alfanumérica grande y en negrita pesada */
          .edison-code-value {
            font-family: 'Arial Black', Arial, -apple-system, sans-serif;
            font-size: 26px;
            font-weight: 900;
            color: #000000;
            letter-spacing: 0.5px;
            line-height: 1;
            text-align: left;
            margin-top: 1px;
          }

          /* Formato de impresión para rollos térmicos e impresoras de etiquetas */
          @media print {
            body {
              background: #ffffff;
              padding: 0;
              margin: 0;
            }
            .print-toolbar {
              display: none !important;
            }
            .labels-container {
              gap: 0;
            }
            .edison-label-card {
              border: 1px dashed #e2e8f0;
              page-break-inside: avoid;
              break-inside: avoid;
              margin: 0 0 3mm 0;
            }
          }
        </style>
      </head>
      <body>
        <div class="print-toolbar">
          <div class="toolbar-info">
            <span>🏷️ Modelo Oficial Edison Maquinaria</span>
            <span class="badge-count">${labels.length} etiqueta(s)</span>
          </div>
          <div>
            <button class="btn-print" onclick="window.print()">🖨 Imprimir en Papel</button>
            <button class="btn-zpl" onclick="downloadZpl()">📥 Descargar ZPL (Zebra)</button>
          </div>
        </div>
        <div class="labels-container">
          ${labelsHtml}
        </div>
        <script>
          function downloadZpl() {
            const zplText = ${JSON.stringify(zplData)};
            const blob = new Blob([zplText], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'etiquetas_edison_' + Date.now() + '.zpl';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
          }
        </script>
      </body>
    </html>
  `);

  printWindow.document.close();
}

/**
 * Descarga directamente el lote de etiquetas en formato ZPL-II para impresoras Zebra / TSC
 */
export function downloadLabelsZpl(labels: LabelItem[], filename = 'etiquetas_edison.zpl'): void {
  downloadZplFile(filename, generateBatchZpl(labels));
}

/**
 * Función rápida para imprimir la etiqueta de cabecera de un Rack completo
 */
export function printRackHeaderLabel(rackName: string, branchName: string, roomName?: string): void {
  const fullLoc = roomName ? `${branchName} • ${roomName}` : branchName;
  printLocationLabels([{
    barcodeLocation: rackName,
    codeText: rackName,
    description: `CABECERA DE RACK ${rackName} • ${fullLoc}`,
    isHeader: true,
    rackName,
    branchName
  }]);
}

/**
 * Función rápida para imprimir la etiqueta individual de un artículo o producto
 */
export function printArticleLabel(article: { id: string; description?: string; branchName?: string }): void {
  printLocationLabels([{
    barcodeLocation: article.id,
    codeText: article.id,
    description: article.description || article.id,
    articleId: article.id,
    articleDescription: article.description,
    branchName: article.branchName
  }]);
}
