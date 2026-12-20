import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { format, isSameMonth, subMonths } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Download,
  FileText,
  Inbox,
  Loader2,
  Minus,
  Receipt,
  Wallet,
} from 'lucide-react';
import { usePageTitle } from '../hooks/usePageTitle';
import { useOrders, type ServiceOrder } from '../context/OrderContext';
import { exportAccountingToExcel } from '../utils/excelExport';
import { triggerHaptic } from '../utils/haptics';
import { Skeleton } from '../components/ui/Skeleton';

type Trend = 'up' | 'down' | 'flat' | 'new';

interface Movement {
  id: string;
  when: Date;
  amount: number;
  customer: string;
}

const OPEN_STATUSES = new Set<ServiceOrder['status']>([
  'recibida',
  'en_proceso',
  'pendiente_entrega',
  'vencida',
  'incumplida',
]);

const STATUS_LABEL: Record<string, string> = {
  recibida: 'Recibidas',
  en_proceso: 'En proceso',
  pendiente_entrega: 'Por entregar',
  vencida: 'Vencidas',
  incumplida: 'Incumplidas',
};

function monthLabel(date: Date) {
  const label = format(date, 'MMMM yyyy', { locale: es });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatMoney(val: number) {
  return `$ ${Math.round(val).toLocaleString('es-CO')}`;
}

function parseMoneyFromDescription(description: string) {
  const match =
    description.match(/Abono de \$?\s*([\d.,]+)/i) ||
    description.match(/\$?\s*([\d.,]+)/);
  if (!match) return 0;
  const amount = parseFloat(match[1].replace(/\./g, '').replace(/,/g, ''));
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function trendFor(current: number, previous: number): { trend: Trend; text: string } {
  if (previous === 0) {
    return current > 0
      ? { trend: 'new', text: 'Sin mes anterior' }
      : { trend: 'flat', text: 'Sin cambio' };
  }
  const percent = ((current - previous) / previous) * 100;
  if (Math.abs(percent) < 0.05) return { trend: 'flat', text: '0%' };
  return {
    trend: percent > 0 ? 'up' : 'down',
    text: `${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`,
  };
}

const Accounting = () => {
  usePageTitle('Balance contable');
  const { orders, loading } = useOrders();
  const reduceMotion = useReducedMotion();
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const now = useMemo(() => new Date(), []);
  const previousMonth = useMemo(() => subMonths(now, 1), [now]);

  const data = useMemo(() => {
    let currentVentas = 0;
    let currentRecaudo = 0;
    let prevVentas = 0;
    let prevRecaudo = 0;
    let cartera = 0;
    let monthOrders = 0;
    const pipeline: Record<string, number> = {};
    const movements: Movement[] = [];

    const validOrders = orders.filter(
      (order) => !order.is_demo && order.status !== 'cancelada' && order.recordType !== 'cotizacion',
    );

    for (const order of validOrders) {
      const createdAt = new Date(order.createdAt);
      const createdThisMonth = isSameMonth(createdAt, now);
      const createdLastMonth = isSameMonth(createdAt, previousMonth);

      if (createdThisMonth) {
        currentVentas += order.totalCost || 0;
        monthOrders += 1;
      } else if (createdLastMonth) {
        prevVentas += order.totalCost || 0;
      }

      let hasFinancialHistory = false;
      for (const entry of order.history || []) {
        if (entry.type !== 'financiero' || !entry.timestamp) continue;
        const amount = parseMoneyFromDescription(entry.description || '');
        if (amount <= 0) continue;
        hasFinancialHistory = true;
        const when = new Date(entry.timestamp);
        if (isSameMonth(when, now)) {
          currentRecaudo += amount;
          movements.push({
            id: entry.id,
            when,
            amount,
            customer: order.customerName,
          });
        } else if (isSameMonth(when, previousMonth)) {
          prevRecaudo += amount;
        }
      }

      if (!hasFinancialHistory && (order.depositAmount || 0) > 0) {
        const effective = order.completedAt ? new Date(order.completedAt) : createdAt;
        if (isSameMonth(effective, now)) currentRecaudo += order.depositAmount;
        else if (isSameMonth(effective, previousMonth)) prevRecaudo += order.depositAmount;
      }

      if (order.status !== 'completada') {
        cartera += order.pendingBalance || 0;
        if (OPEN_STATUSES.has(order.status)) {
          pipeline[order.status] = (pipeline[order.status] || 0) + 1;
        }
      }
    }

    movements.sort((a, b) => b.when.getTime() - a.when.getTime());

    const openCount = Object.values(pipeline).reduce((sum, count) => sum + count, 0);
    const coverage = currentVentas > 0 ? Math.min(100, (currentRecaudo / currentVentas) * 100) : null;

    return {
      validCount: validOrders.length,
      monthOrders,
      openCount,
      cartera,
      currentVentas,
      currentRecaudo,
      coverage,
      recaudoOutsideSales: currentVentas === 0 && currentRecaudo > 0,
      ventasTrend: trendFor(currentVentas, prevVentas),
      recaudoTrend: trendFor(currentRecaudo, prevRecaudo),
      pipeline: [...OPEN_STATUSES].map((status) => ({
        status,
        label: STATUS_LABEL[status],
        count: pipeline[status] || 0,
      })).filter((row) => row.count > 0),
      movements: movements.slice(0, 6),
    };
  }, [orders, now, previousMonth]);

  const exportableCount = orders.filter((order) => !order.is_demo && order.status !== 'cancelada').length;

  const handleExport = async () => {
    if (exporting) return;
    if (exportableCount === 0) {
      setExportMessage({ tone: 'err', text: 'No hay órdenes reales para exportar.' });
      triggerHaptic('error');
      return;
    }
    setExporting(true);
    setExportMessage(null);
    try {
      await exportAccountingToExcel(orders);
      triggerHaptic('success');
      setExportMessage({ tone: 'ok', text: 'El archivo de Excel se descargó.' });
    } catch {
      triggerHaptic('error');
      setExportMessage({ tone: 'err', text: 'No se pudo generar el archivo. Inténtalo de nuevo.' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#1a1622] px-4 pb-32 pt-6">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
              <FileText size={14} aria-hidden="true" />
              Gestión financiera
            </p>
            <h1 className="text-3xl font-black tracking-tight text-white">Balance contable</h1>
            <p className="mt-2 text-sm text-slate-300">
              {monthLabel(now)}
              <span className="text-slate-500"> · comparado con {monthLabel(previousMonth)}</span>
            </p>
          </div>

          <div className="flex flex-col items-stretch gap-2 sm:items-end">
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || loading}
              aria-busy={exporting}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1622] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size={18} aria-hidden="true" />
              )}
              {exporting ? 'Generando Excel…' : 'Exportar a Excel'}
            </button>
            <p className="text-xs text-slate-400" aria-live="polite">
              {exportMessage?.text ||
                (loading
                  ? 'Cargando registros…'
                  : exportableCount === 0
                    ? 'Sin órdenes exportables'
                    : `${exportableCount} ${exportableCount === 1 ? 'registro' : 'registros'} en el archivo`)}
            </p>
          </div>
        </header>

        {exportMessage && (
          <p
            role="status"
            className={`mb-6 rounded-2xl border px-4 py-3 text-sm ${
              exportMessage.tone === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {exportMessage.text}
          </p>
        )}

        {loading ? (
          <AccountingSkeleton />
        ) : data.validCount === 0 ? (
          <EmptyLedger />
        ) : (
          <div className="space-y-6">
            <section aria-label="Indicadores del mes" className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <StatCard
                reduceMotion={!!reduceMotion}
                delay={0}
                label="Ventas brutas"
                hint="Órdenes creadas este mes"
                value={formatMoney(data.currentVentas)}
                trend={data.ventasTrend}
                goodWhen="up"
              />
              <StatCard
                reduceMotion={!!reduceMotion}
                delay={0.05}
                label="Recaudo del mes"
                hint="Abonos registrados este mes"
                value={formatMoney(data.currentRecaudo)}
                trend={data.recaudoTrend}
                goodWhen="up"
              />
              <article className="rounded-[28px] border border-white/10 bg-white/[0.03] p-6">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Cartera abierta</p>
                <p className="mt-3 text-2xl font-black tabular-nums text-white">{formatMoney(data.cartera)}</p>
                <p className="mt-2 text-sm text-slate-300">
                  {data.openCount === 0
                    ? 'No hay órdenes abiertas'
                    : `${data.openCount} ${data.openCount === 1 ? 'orden abierta' : 'órdenes abiertas'}`}
                </p>
              </article>
            </section>

            <section
              aria-labelledby="composicion-title"
              className="rounded-[28px] border border-emerald-500/20 bg-gradient-to-br from-emerald-500/10 to-transparent p-6 sm:p-8"
            >
              <div className="mb-6 flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                  <Wallet size={18} aria-hidden="true" />
                </span>
                <div>
                  <h2 id="composicion-title" className="text-base font-bold text-white">
                    Composición del mes
                  </h2>
                  <p className="text-sm text-slate-300">{data.monthOrders} órdenes nuevas</p>
                </div>
              </div>

              {data.coverage === null ? (
                <p className="text-sm text-slate-300">
                  {data.recaudoOutsideSales
                    ? 'Este mes no hay ventas nuevas. El recaudo corresponde a órdenes de meses anteriores.'
                    : 'Todavía no hay ventas registradas en este mes.'}
                </p>
              ) : (
                <div>
                  <div className="mb-2 flex items-baseline justify-between gap-4">
                    <p className="text-sm text-slate-200">Recaudo frente a las ventas del mes</p>
                    <p className="text-sm font-bold tabular-nums text-white">{Math.round(data.coverage)}%</p>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-black/30"
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(data.coverage)}
                    aria-label="Porcentaje de las ventas del mes cubierto por el recaudo del mes"
                  >
                    <div
                      className="h-full rounded-full bg-emerald-400"
                      style={{ width: `${data.coverage}%` }}
                    />
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-slate-400">
                    El recaudo puede incluir abonos de órdenes creadas antes de este mes, así que el porcentaje es una referencia y puede superar el ritmo de las ventas nuevas.
                  </p>
                </div>
              )}

              {data.pipeline.length > 0 && (
                <ul className="mt-6 flex flex-wrap gap-2" aria-label="Órdenes abiertas por estado">
                  {data.pipeline.map((row) => (
                    <li
                      key={row.status}
                      className="rounded-full border border-white/10 bg-black/20 px-3 py-1.5 text-xs font-semibold text-slate-200"
                    >
                      {row.label}
                      <span className="ml-2 tabular-nums text-white">{row.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="movimientos-title" className="rounded-[28px] border border-white/10 bg-white/[0.03] p-6 sm:p-8">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-slate-300">
                    <Receipt size={18} aria-hidden="true" />
                  </span>
                  <h2 id="movimientos-title" className="text-base font-bold text-white">
                    Abonos de este mes
                  </h2>
                </div>
                <Link
                  to="/orders"
                  className="rounded-xl px-3 py-2 text-sm font-semibold text-emerald-300 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                >
                  Ver órdenes
                </Link>
              </div>

              {data.movements.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-slate-300">
                  Este mes aún no hay abonos con monto en el historial. Los depósitos sin detalle siguen sumando en el recaudo.
                </p>
              ) : (
                <ul className="divide-y divide-white/5">
                  {data.movements.map((movement) => (
                    <li key={movement.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">{movement.customer}</p>
                        <p className="text-xs text-slate-400">
                          <time dateTime={movement.when.toISOString()}>
                            {format(movement.when, "d 'de' MMMM, HH:mm", { locale: es })}
                          </time>
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-bold tabular-nums text-emerald-300">
                        {formatMoney(movement.amount)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <p className="flex items-start gap-2 px-1 text-xs leading-relaxed text-slate-400">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
              Cotizaciones, órdenes de demostración y canceladas quedan fuera de estos totales.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

function StatCard({
  label,
  hint,
  value,
  trend,
  goodWhen,
  delay,
  reduceMotion,
}: {
  label: string;
  hint: string;
  value: string;
  trend: { trend: Trend; text: string };
  goodWhen: 'up' | 'down';
  delay: number;
  reduceMotion: boolean;
}) {
  const favorable =
    trend.trend === 'flat' || trend.trend === 'new' ? null : trend.trend === goodWhen;
  const tone =
    favorable === null ? 'text-slate-300' : favorable ? 'text-emerald-300' : 'text-rose-300';
  const Icon = trend.trend === 'up' ? ArrowUpRight : trend.trend === 'down' ? ArrowDownRight : Minus;
  const spoken =
    trend.trend === 'up' ? 'Aumentó' : trend.trend === 'down' ? 'Disminuyó' : trend.trend === 'new' ? 'Sin base de comparación' : 'Sin cambio';

  return (
    <motion.article
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.35 }}
      className="rounded-[28px] border border-white/10 bg-white/[0.03] p-6"
    >
      <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{label}</h2>
      <p className="mt-3 text-2xl font-black tabular-nums text-white">{value}</p>
      <p className={`mt-2 flex items-center gap-1.5 text-sm font-semibold ${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span className="sr-only">{spoken}. </span>
        <span>{trend.text}</span>
        <span className="font-normal text-slate-400">vs mes anterior</span>
      </p>
      <p className="mt-2 text-xs text-slate-400">{hint}</p>
    </motion.article>
  );
}

function EmptyLedger() {
  return (
    <div className="rounded-[28px] border border-dashed border-white/15 px-6 py-16 text-center">
      <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-slate-300">
        <Inbox size={22} aria-hidden="true" />
      </span>
      <h2 className="text-lg font-bold text-white">Aún no hay movimientos contables</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-300">
        Cuando existan órdenes reales, este balance mostrará ventas, recaudo y cartera. Las cotizaciones y los registros de prueba no aparecen aquí.
      </p>
      <Link
        to="/orders"
        className="mt-6 inline-flex h-11 items-center justify-center rounded-2xl bg-white px-5 text-sm font-bold text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1622]"
      >
        Ir a órdenes
      </Link>
    </div>
  );
}

function AccountingSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Cargando el balance</span>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="rounded-[28px] border border-white/10 bg-white/[0.03] p-6">
            <Skeleton className="mb-4 h-3 w-24" />
            <Skeleton className="mb-3 h-8 w-32" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))}
      </div>
      <div className="rounded-[28px] border border-white/10 bg-white/[0.03] p-8">
        <Skeleton className="mb-6 h-5 w-48" />
        <Skeleton className="h-2 w-full" />
      </div>
    </div>
  );
}

export default Accounting;
