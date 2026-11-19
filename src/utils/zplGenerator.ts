/**
 * zplGenerator.ts
 * Generador nativo de código ZPL-II (Zebra Programming Language) para WMS Edison.
 * Produce comandos de control directo para impresoras térmicas industriales
 * (Zebra ZT411, ZD421, GX420d, GK420t, Honeywell, TSC y compatibles).
 */

import type { LabelItem } from './barcodeGenerator';

export interface ZplPrintOptions {
  dpi?: 203 | 300; // 203 DPI (8 dots/mm) o 300 DPI (12 dots/mm)
  widthMm?: number; // Por defecto 100 mm (4 pulgadas)
  heightMm?: number; // Por defecto 50 mm (2 pulgadas)
  darkness?: number; // Contraste térmico (0 a 30)
  printSpeed?: number; // Velocidad de avance (2 a 6 pulgadas/seg)
}

/**
 * Convierte milímetros a puntos térmicos (dots) según la resolución DPI
 */
export function mmToDots(mm: number, dpi = 203): number {
  const dotsPerMm = dpi === 300 ? 11.81 : 8;
  return Math.round(mm * dotsPerMm);
}

/**
 * Sanitiza texto eliminando caracteres acentuados o especiales no soportados en fuentes ZPL estándar
 */
export function sanitizeZplText(text: string): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Eliminar tildes
    .replace(/ñ/g, 'N')
    .replace(/Ñ/g, 'N')
    .replace(/[^\x20-\x7E]/g, '') // Conservar solo ASCII imprimible
    .trim();
}

/**
 * Genera el código ZPL para una etiqueta de ubicación de estantería/celda (4" x 2")
 */
export function generateLocationZpl(item: LabelItem, options: ZplPrintOptions = {}): string {
  const dpi = options.dpi || 203;
  const widthDots = mmToDots(options.widthMm || 100, dpi);
  const heightDots = mmToDots(options.heightMm || 50, dpi);
  const darkness = options.darkness ?? 22;

  const branchText = sanitizeZplText(item.branchName || 'ALMACEN GENERAL');
  const rackText = sanitizeZplText(item.rackName || 'RACK');
  const levelText = item.row !== undefined ? `NIVEL: ${item.row}` : '';
  const colText = item.col !== undefined ? `SEC: ${item.col}` : '';
  const locationHeader = `${rackText}   ${levelText}   ${colText}`.trim();
  const barcodeValue = sanitizeZplText(item.barcodeLocation || item.articleId || 'N/A');
  const displayCode = sanitizeZplText(item.codeText || item.articleId || item.barcodeLocation);
  const descText = sanitizeZplText(item.description || item.articleDescription || 'UBICACION ESTANDARIZADA');

  return `
^XA
^PW${widthDots}
^LL${heightDots}
^PON
^MD${darkness}
^LH0,0

~SD${darkness}

^FO40,30^A0N,32,32^FDEDISON MAQUINARIA • ${branchText}^FS
^FO40,68^GB${widthDots - 80},2,2^FS

^FO40,82^A0N,44,44^FD${locationHeader}^FS
^FO40,132^A0N,24,24^FD${descText.substring(0, 50)}^FS

^FO40,175^BY3,3,110^BCN,110,Y,N,N
^FD${barcodeValue}^FS

^FO40,325^A0N,46,46^FD${displayCode}^FS

^XZ
`.trim();
}

/**
 * Genera el código ZPL para una etiqueta individual de producto/SKU
 */
export function generateArticleZpl(
  article: { id: string; description?: string; branchName?: string; price?: number },
  options: ZplPrintOptions = {}
): string {
  const dpi = options.dpi || 203;
  const widthDots = mmToDots(options.widthMm || 100, dpi);
  const heightDots = mmToDots(options.heightMm || 50, dpi);
  const darkness = options.darkness ?? 22;

  const branchText = sanitizeZplText(article.branchName || 'EDISON MAQUINARIA');
  const skuText = sanitizeZplText(article.id);
  const descText = sanitizeZplText(article.description || article.id);

  return `
^XA
^PW${widthDots}
^LL${heightDots}
^PON
^MD${darkness}
^LH0,0

^FO40,30^A0N,30,30^FD${branchText}^FS
^FO40,65^GB${widthDots - 80},2,2^FS

^FO40,80^A0N,28,28^FD${descText.substring(0, 48)}^FS
${descText.length > 48 ? `^FO40,112^A0N,26,26^FD${descText.substring(48, 96)}^FS` : ''}

^FO40,155^BY3,3,105^BCN,105,Y,N,N
^FD${skuText}^FS

^FO40,300^A0N,48,48^FD${skuText}^FS

^XZ
`.trim();
}

/**
 * Genera un lote completo de etiquetas ZPL en un solo trabajo de impresión
 */
export function generateBatchZpl(items: LabelItem[], options: ZplPrintOptions = {}): string {
  if (!items || items.length === 0) return '';
  return items.map(item => generateLocationZpl(item, options)).join('\n\n');
}

/**
 * Descarga directamente un archivo `.zpl` al equipo local del usuario
 */
export function downloadZplFile(filename: string, zplContent: string): void {
  const blob = new Blob([zplContent], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.zpl') ? filename : `${filename}.zpl`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Envía directamente el código ZPL a una impresora térmica en red local vía puerto TCP raw (9100)
 */
export async function sendZplToNetworkPrinter(
  printerIp: string,
  zplContent: string,
  port = 9100
): Promise<{ success: boolean; message: string }> {
  try {
    // Intentar envío directo vía endpoint proxy o Web Socket local
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    await fetch(`http://${printerIp}:${port}`, {
      method: 'POST',
      body: zplContent,
      headers: { 'Content-Type': 'text/plain' },
      mode: 'no-cors',
      signal: controller.signal
    });

    clearTimeout(timeout);
    return {
      success: true,
      message: `✔ Comando ZPL transmitido a impresora ${printerIp}:${port}`
    };
  } catch (err: any) {
    // Si la seguridad del navegador bloquea HTTP a puerto 9100 directo, descargar archivo ZPL
    downloadZplFile(`impresion_${Date.now()}.zpl`, zplContent);
    return {
      success: true,
      message: `📥 Descargado archivo ZPL para envío directo (red local aislada de navegador: ${err.message})`
    };
  }
}
