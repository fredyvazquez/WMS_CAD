/**
 * WMS Edison - Optimizador de Imágenes y Eliminador de Fondo
 * Procesa fotos en el cliente para:
 * 1. Reducir resolución y comprimir (evita saturar el servidor / almacenamiento).
 * 2. Quitar fondo con segmentación inteligente y suavizado de bordes (alpha feathering).
 * 3. Producir vistas previas antes/después con soporte para transparencia o fondo blanco de estudio.
 */

export interface OptimizationResult {
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalSizeBytes: number;
  reductionPercentage: number;
}

export interface RemoveBgOptions {
  tolerance?: number; // 1 a 100 (defecto 30)
  feather?: number; // 1 a 5 (defecto 2)
  backgroundMode?: 'transparent' | 'white' | 'light_gray';
  sampledColor?: { r: number; g: number; b: number } | null;
  protectCenter?: boolean; // Protege el área central del objeto contra perforaciones
}

/**
 * Convierte un File, Blob o DataURL a un elemento Image cargado.
 */
export const loadImage = (src: File | Blob | string): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error('No se pudo cargar la imagen: ' + err));

    if (typeof src === 'string') {
      img.src = src;
    } else {
      const url = URL.createObjectURL(src);
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.src = url;
    }
  });
};

/**
 * Optimiza y reduce la resolución de una imagen manteniendo su relación de aspecto.
 * Convierte a WebP (o JPEG) a calidad balanceada (0.80) reduciendo archivos de 5-10MB a 40-70KB.
 */
export const optimizeImage = async (
  source: File | Blob | string,
  maxWidth = 1000,
  maxHeight = 1000,
  quality = 0.82
): Promise<OptimizationResult> => {
  let originalSizeBytes = 0;
  if (typeof source !== 'string') {
    originalSizeBytes = source.size;
  } else if (source.startsWith('data:')) {
    // Estimación de tamaño base64
    const base64Len = source.length - source.indexOf(',') - 1;
    originalSizeBytes = Math.round((base64Len * 3) / 4);
  }

  const img = await loadImage(source);

  // Calcular nuevas dimensiones manteniendo aspect ratio
  let targetWidth = img.naturalWidth || img.width;
  let targetHeight = img.naturalHeight || img.height;

  if (targetWidth > maxWidth || targetHeight > maxHeight) {
    const ratio = Math.min(maxWidth / targetWidth, maxHeight / targetHeight);
    targetWidth = Math.round(targetWidth * ratio);
    targetHeight = Math.round(targetHeight * ratio);
  }

  // Dibujar en canvas con suavizado bicúbico
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No se pudo inicializar canvas 2D');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  // Intentar exportar a WebP con fallback a JPEG
  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  const base64Content = dataUrl.substring(dataUrl.indexOf(',') + 1);
  const sizeBytes = Math.round((base64Content.length * 3) / 4);
  const reductionPercentage = originalSizeBytes > 0 
    ? Math.max(0, Math.round(((originalSizeBytes - sizeBytes) / originalSizeBytes) * 100))
    : 0;

  return {
    dataUrl,
    width: targetWidth,
    height: targetHeight,
    sizeBytes,
    originalSizeBytes: originalSizeBytes || sizeBytes,
    reductionPercentage
  };
};

/**
 * Algoritmo de eliminación de fondo por segmentación cromática,
 * análisis de bordes perimetrales y mapa de luminancia/contraste.
 */
export const removeBackground = async (
  source: File | Blob | string,
  options: RemoveBgOptions = {}
): Promise<string> => {
  const {
    tolerance = 32,
    feather = 2,
    backgroundMode = 'transparent',
    sampledColor = null,
    protectCenter = true
  } = options;

  const img = await loadImage(source);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No se pudo inicializar canvas 2D');

  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // 1. Determinar el color de fondo dominante
  let bgR = 255;
  let bgG = 255;
  let bgB = 255;

  if (sampledColor) {
    bgR = sampledColor.r;
    bgG = sampledColor.g;
    bgB = sampledColor.b;
  } else {
    // Muestreo perimetral (esquinas y bordes exteriores)
    let sampleCount = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    const samplePixel = (x: number, y: number) => {
      const idx = (y * width + x) * 4;
      sumR += data[idx];
      sumG += data[idx + 1];
      sumB += data[idx + 2];
      sampleCount++;
    };

    // Esquinas (10x10 bloques)
    const cornerSize = Math.min(12, Math.floor(width / 10), Math.floor(height / 10));
    for (let y = 0; y < cornerSize; y++) {
      for (let x = 0; x < cornerSize; x++) {
        samplePixel(x, y); // Superior izquierda
        samplePixel(width - 1 - x, y); // Superior derecha
        samplePixel(x, height - 1 - y); // Inferior izquierda
        samplePixel(width - 1 - x, height - 1 - y); // Inferior derecha
      }
    }

    if (sampleCount > 0) {
      bgR = Math.round(sumR / sampleCount);
      bgG = Math.round(sumG / sampleCount);
      bgB = Math.round(sumB / sampleCount);
    }
  }

  // 2. Umbral de tolerancia normalizado (0 - 255)
  // tolerance viene de 1 a 100
  const thresholdDist = (tolerance / 100) * 180;
  const featherDist = (feather / 100) * 80;

  // Centro de la imagen para protección central opcional
  const centerX = width / 2;
  const centerY = height / 2;
  const maxRadius = Math.sqrt(centerX * centerX + centerY * centerY);

  // 3. Procesar cada píxel y calcular canal alfa
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Distancia euclidiana ponderada en espacio de color (ponderación perceptual CIE)
      // Ojo humano es más sensible al verde (0.587), luego rojo (0.299), luego azul (0.114)
      const dr = r - bgR;
      const dg = g - bgG;
      const db = b - bgB;
      const dist = Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.25;

      // Factor de protección de área central: si está en el centro, el umbral es más estricto
      let effectiveThreshold = thresholdDist;
      if (protectCenter) {
        const dxCenter = x - centerX;
        const dyCenter = y - centerY;
        const distCenterNorm = Math.sqrt(dxCenter * dxCenter + dyCenter * dyCenter) / maxRadius;
        // Píxeles cercanos al centro requieren mayor diferencia para ser eliminados
        effectiveThreshold = thresholdDist * (0.65 + distCenterNorm * 0.35);
      }

      let alpha = 255;
      if (dist <= effectiveThreshold) {
        // Fondo completo
        alpha = 0;
      } else if (dist < effectiveThreshold + featherDist) {
        // Zona de transición / borde suavizado
        const t = (dist - effectiveThreshold) / featherDist;
        alpha = Math.round(Math.pow(t, 1.2) * 255);
      } else {
        alpha = 255;
      }

      // Aplicar color según modo de fondo elegido
      if (backgroundMode === 'white') {
        if (alpha === 0) {
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
          data[idx + 3] = 255;
        } else if (alpha < 255) {
          const factor = alpha / 255;
          data[idx] = Math.round(r * factor + 255 * (1 - factor));
          data[idx + 1] = Math.round(g * factor + 255 * (1 - factor));
          data[idx + 2] = Math.round(b * factor + 255 * (1 - factor));
          data[idx + 3] = 255;
        }
      } else if (backgroundMode === 'light_gray') {
        const gray = 248;
        if (alpha === 0) {
          data[idx] = gray;
          data[idx + 1] = gray;
          data[idx + 2] = gray;
          data[idx + 3] = 255;
        } else if (alpha < 255) {
          const factor = alpha / 255;
          data[idx] = Math.round(r * factor + gray * (1 - factor));
          data[idx + 1] = Math.round(g * factor + gray * (1 - factor));
          data[idx + 2] = Math.round(b * factor + gray * (1 - factor));
          data[idx + 3] = 255;
        }
      } else {
        // Transparent mode
        data[idx + 3] = alpha;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // En modo transparente usamos PNG para preservar alfa perfecto, o WebP si está disponible
  if (backgroundMode === 'transparent') {
    return canvas.toDataURL('image/png');
  } else {
    return canvas.toDataURL('image/webp', 0.88);
  }
};

/**
 * Formato amigable de tamaño de archivo en KB o MB.
 */
export const formatBytes = (bytes: number): string => {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

/**
 * Rota una imagen en grados especificados (por defecto 90 grados a favor de las agujas del reloj).
 */
export const rotateImage = async (source: string, degrees = 90): Promise<string> => {
  const img = await loadImage(source);
  const canvas = document.createElement('canvas');
  const normalizedDegrees = ((degrees % 360) + 360) % 360;
  const rad = (normalizedDegrees * Math.PI) / 180;
  const is90or270 = normalizedDegrees === 90 || normalizedDegrees === 270;
  
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;

  canvas.width = is90or270 ? origH : origW;
  canvas.height = is90or270 ? origW : origH;
  
  const ctx = canvas.getContext('2d');
  if (!ctx) return source;
  
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(img, -origW / 2, -origH / 2);
  
  return canvas.toDataURL('image/webp', 0.85);
};

/**
 * Recorta una imagen en base a coordenadas rectangulares exactas.
 */
export const cropImage = async (
  source: string, 
  cropRect: { x: number; y: number; width: number; height: number }
): Promise<string> => {
  const img = await loadImage(source);
  const canvas = document.createElement('canvas');
  const w = Math.max(1, Math.round(cropRect.width));
  const h = Math.max(1, Math.round(cropRect.height));
  
  canvas.width = w;
  canvas.height = h;
  
  const ctx = canvas.getContext('2d');
  if (!ctx) return source;
  
  ctx.drawImage(
    img, 
    Math.round(cropRect.x), 
    Math.round(cropRect.y), 
    w, 
    h, 
    0, 
    0, 
    w, 
    h
  );
  
  return canvas.toDataURL('image/webp', 0.85);
};

