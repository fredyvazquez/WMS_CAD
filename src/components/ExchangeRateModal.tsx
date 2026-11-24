import React, { useState } from 'react';
import { DollarSign, RefreshCw, X, Check, Globe } from 'lucide-react';
import { type ExchangeRates, saveExchangeRates, fetchLiveExchangeRates } from '../utils/exchangeRates';
import { useModalClose } from '../hooks/useModalClose';

interface ExchangeRateModalProps {
  isOpen: boolean;
  onClose: () => void;
  rates: ExchangeRates;
  onRatesUpdated: (rates: ExchangeRates) => void;
}

export const ExchangeRateModal: React.FC<ExchangeRateModalProps> = ({
  isOpen,
  onClose,
  rates,
  onRatesUpdated
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'exchange-rate-modal',
    isOpen,
    onClose,
  });

  const [usdInput, setUsdInput] = useState<string>(String(rates.usdToMxn));
  const [eurInput, setEurInput] = useState<string>(String(rates.eurToMxn));
  const [isFetchingLive, setIsFetchingLive] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const usd = parseFloat(usdInput);
    const eur = parseFloat(eurInput);

    if (isNaN(usd) || usd <= 0) {
      alert('Por favor ingresa un tipo de cambio válido para USD.');
      return;
    }

    const updated = saveExchangeRates({
      usdToMxn: usd,
      eurToMxn: isNaN(eur) || eur <= 0 ? rates.eurToMxn : eur,
      source: 'MANUAL'
    });

    onRatesUpdated(updated);
    setSuccessMsg('Tipo de cambio guardado correctamente');
    setTimeout(() => {
      setSuccessMsg(null);
      onClose();
    }, 900);
  };

  const handleFetchLive = async () => {
    setIsFetchingLive(true);
    setSuccessMsg(null);
    try {
      const live = await fetchLiveExchangeRates();
      setUsdInput(String(live.usdToMxn));
      setEurInput(String(live.eurToMxn));
      onRatesUpdated(live);
      setSuccessMsg(`Actualizado en vivo: 1 USD = $${live.usdToMxn.toFixed(2)} MXN`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch {
      alert('No se pudo consultar el servicio en línea.');
    } finally {
      setIsFetchingLive(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col"
        {...contentProps}
      >
        {/* Encabezado */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
              <DollarSign size={18} />
            </div>
            <div>
              <h3 className="text-sm font-black text-white tracking-tight">Tipo de Cambio Oficial</h3>
              <p className="text-[11px] text-slate-400">Conversión de artículos en USD y EUR a Pesos MXN</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Contenido */}
        <form onSubmit={handleSave} className="p-5 space-y-4">
          {successMsg && (
            <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2 animate-in fade-in">
              <Check size={16} />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Dólar Americano */}
          <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-2xl space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  US / USD
                </span>
                Dólar Americano
              </span>
              <span className="text-[10px] text-slate-500 font-mono">1 USD = ? MXN</span>
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-sm">$</span>
              <input
                type="number"
                step="0.0001"
                min="1"
                max="100"
                value={usdInput}
                onChange={(e) => setUsdInput(e.target.value)}
                className="w-full pl-7 pr-16 py-2 bg-slate-900 border border-slate-700 rounded-xl font-mono text-base font-bold text-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                placeholder="18.61"
                required
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs font-bold">MXN</span>
            </div>
          </div>

          {/* Euro */}
          <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-2xl space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                  EU / EUR
                </span>
                Euro
              </span>
              <span className="text-[10px] text-slate-500 font-mono">1 EUR = ? MXN</span>
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-sm">$</span>
              <input
                type="number"
                step="0.0001"
                min="1"
                max="100"
                value={eurInput}
                onChange={(e) => setEurInput(e.target.value)}
                className="w-full pl-7 pr-16 py-2 bg-slate-900 border border-slate-700 rounded-xl font-mono text-base font-bold text-purple-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
                placeholder="20.84"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs font-bold">MXN</span>
            </div>
          </div>

          {/* Botones de acción rápida de T.C. */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleFetchLive}
              disabled={isFetchingLive}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Obtener cotización interbancaria en tiempo real"
            >
              <RefreshCw size={13} className={isFetchingLive ? 'animate-spin text-emerald-400' : 'text-slate-400'} />
              <span>{isFetchingLive ? 'Consultando...' : 'Actualizar en vivo'}</span>
            </button>

            <button
              type="submit"
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-lg shadow-emerald-900/30 transition-all cursor-pointer"
            >
              Guardar Tipo de Cambio
            </button>
          </div>

          {/* Información y Fuente */}
          <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500">
            <div className="flex items-center gap-1">
              <Globe size={11} />
              <span>Fuente: {rates.source === 'BANXICO_LIVE' ? 'Interbancario en vivo' : 'Configuración personalizada'}</span>
            </div>
            <span>{new Date(rates.lastUpdated).toLocaleDateString()}</span>
          </div>
        </form>
      </div>
    </div>
  );
};
