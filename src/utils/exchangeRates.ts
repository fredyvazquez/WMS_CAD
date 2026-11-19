/**
 * WMS Edison - Gestor de Tipos de Cambio Oficiales (USD / EUR / MXN)
 * Permite conversión automática de precios en dólares (US), euros (EU) y pesos (MN)
 * con actualización en vivo desde API abierta y ajuste manual por parte del operador.
 */

import currenciesData from '../data/article_currencies.json';

const CURRENCIES_MAP: Record<string, { s: string; c: string }> = (currenciesData as any) || {};

export interface ExchangeRates {
  usdToMxn: number;
  eurToMxn: number;
  lastUpdated: string;
  source: 'BANXICO_LIVE' | 'MANUAL' | 'DEFAULT';
}

const STORAGE_KEY = 'wms_exchange_rates';

export interface ArticleCurrencyInfo {
  sale: 'MN' | 'US' | 'EU';
  cost: 'MN' | 'US' | 'EU';
}

/**
 * Determina con certeza la moneda de venta y costo de un artículo (MN, US, EU)
 * basándose en el catálogo enriquecido o el diccionario directo extraído de luz.xlsx.
 */
export function getArticleCurrency(
  sku?: string, 
  article?: { currencySale?: string; currencyCost?: string }
): ArticleCurrencyInfo {
  const cleanSku = (sku || '').trim().toUpperCase();
  const lookup = CURRENCIES_MAP[cleanSku];

  let sale: 'MN' | 'US' | 'EU' = 'MN';
  let cost: 'MN' | 'US' | 'EU' = 'MN';

  const artSale = article?.currencySale?.trim().toUpperCase();
  const artCost = article?.currencyCost?.trim().toUpperCase();

  if (artSale === 'US' || artSale === 'EU') {
    sale = artSale as 'US' | 'EU';
  } else if (lookup?.s === 'US' || lookup?.s === 'EU') {
    sale = lookup.s as 'US' | 'EU';
  }

  if (artCost === 'US' || artCost === 'EU') {
    cost = artCost as 'US' | 'EU';
  } else if (lookup?.c === 'US' || lookup?.c === 'EU') {
    cost = lookup.c as 'US' | 'EU';
  }

  return { sale, cost };
}


export const DEFAULT_EXCHANGE_RATES: ExchangeRates = {
  usdToMxn: 18.61,
  eurToMxn: 20.84,
  lastUpdated: new Date().toISOString(),
  source: 'DEFAULT'
};

/**
 * Obtiene los tipos de cambio guardados en caché local o por defecto.
 */
export const getStoredExchangeRates = (): ExchangeRates => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_EXCHANGE_RATES;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.usdToMxn === 'number' && parsed.usdToMxn > 0) {
        return {
          usdToMxn: parsed.usdToMxn,
          eurToMxn: parsed.eurToMxn || DEFAULT_EXCHANGE_RATES.eurToMxn,
          lastUpdated: parsed.lastUpdated || new Date().toISOString(),
          source: parsed.source || 'MANUAL'
        };
      }
    }
  } catch { /* ignore parse error */ }
  return DEFAULT_EXCHANGE_RATES;
};

/**
 * Guarda tipos de cambio en almacenamiento local y emite evento global de actualización.
 */
export const saveExchangeRates = (rates: Partial<ExchangeRates>): ExchangeRates => {
  const current = getStoredExchangeRates();
  const next: ExchangeRates = {
    ...current,
    ...rates,
    lastUpdated: new Date().toISOString()
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('wms_exchange_rate_updated', { detail: next }));
  } catch { /* ignore */ }

  return next;
};

/**
 * Consulta el tipo de cambio oficial en vivo (mercado interbancario USD / MXN / EUR)
 */
export const fetchLiveExchangeRates = async (): Promise<ExchangeRates> => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (data && data.rates && typeof data.rates.MXN === 'number') {
        const usdToMxn = Number(data.rates.MXN.toFixed(4));
        const eurRate = data.rates.EUR ? (data.rates.MXN / data.rates.EUR) : 20.84;
        const eurToMxn = Number(eurRate.toFixed(4));

        const updated: ExchangeRates = {
          usdToMxn,
          eurToMxn,
          lastUpdated: new Date().toISOString(),
          source: 'BANXICO_LIVE'
        };
        saveExchangeRates(updated);
        return updated;
      }
    }
  } catch (e) {
    console.warn('[ExchangeRates] No se pudo obtener tipo de cambio en vivo, usando guardado:', e);
  }

  return getStoredExchangeRates();
};

export interface PriceConversionResult {
  originalAmount: number;
  originalCurrency: 'MN' | 'US' | 'EU';
  amountMxn: number;
  rate: number;
  isConverted: boolean;
  label: string;
}

/**
 * Convierte un monto en moneda original (MN, US, EU) a Pesos Mexicanos (MXN).
 */
export const convertToMxn = (
  amount: number,
  currencyCode?: string,
  rates?: ExchangeRates
): PriceConversionResult => {
  const currentRates = rates || getStoredExchangeRates();
  const cleanCode = (currencyCode || 'MN').trim().toUpperCase();

  if (cleanCode === 'US' || cleanCode === 'USD') {
    const rate = currentRates.usdToMxn;
    return {
      originalAmount: amount,
      originalCurrency: 'US',
      amountMxn: Number((amount * rate).toFixed(2)),
      rate,
      isConverted: true,
      label: 'USD'
    };
  }

  if (cleanCode === 'EU' || cleanCode === 'EUR') {
    const rate = currentRates.eurToMxn;
    return {
      originalAmount: amount,
      originalCurrency: 'EU',
      amountMxn: Number((amount * rate).toFixed(2)),
      rate,
      isConverted: true,
      label: 'EUR'
    };
  }

  return {
    originalAmount: amount,
    originalCurrency: 'MN',
    amountMxn: amount,
    rate: 1.0,
    isConverted: false,
    label: 'MXN'
  };
};
