import { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { Search, Filter, Menu, Plus, Settings2, Save } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NavLink } from 'react-router-dom';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import toast from 'react-hot-toast';
import { SortableClientItem } from './SortableClientItem';
import { GorroNavidad } from '@/components/collector/GorroNavidad';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/schema';
import { format } from 'date-fns';
import { applyLotteryDrawLocally, isLotteryWinnerLoan, parseLotteryLastDraw } from '@/lib/lottery';
import { v4 as uuidv4 } from 'uuid';
import { useSyncStore } from '@/stores/syncStore';
import { SyncService } from '@/services/SyncService';
import { sortByRouteOrder } from '@/lib/routeOrder';
import { colombiaDateFromIso, mergeTodayPayments, paymentsTodaySettingKey } from '@/lib/dailyCollection';
import { daysExpired as calcDaysExpired } from '@/lib/expiredLoan';
import { scheduleSnapshot, weekdayOfDate, formatCollectionDate } from '@/lib/collectionSchedule';
import { buildCompletedToday, completedLoansSettingKey, countWithCompleted, type CompletedLoanEntry } from '@/lib/completedLoans';
import { useClientesEnEspera, quitarClienteDeEspera } from '@/lib/clientesEnEspera';
import { BannerEsperas } from '@/components/collector/BannerEsperas';

// Posición del scroll de la lista: se guarda por día para volver "por donde vas" después de cobrar
const SCROLL_KEY = 'route_list_scroll';

/** Primer ancestro que realmente hace scroll (depende del layout: puede ser la lista o el <main>). */
function getScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const overflowY = getComputedStyle(node).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return null;
}

export function RouteClientList() {
  const [searchTerm, setSearchTerm] = useState('');
  const [isReordering, setIsReordering] = useState(false);
  const [orderedClients, setOrderedClients] = useState<any[]>([]);
  const { isOnline } = useSyncStore();
  const clientesEnEspera = useClientesEnEspera();

  // Real data from Dexie
  const clients = useLiveQuery(() => db.clients.toArray()) || [];
  const loans = useLiveQuery(() => db.loans.toArray()) || [];
  const installments = useLiveQuery(() => db.installments.toArray()) || [];
  const lotterySetting = useLiveQuery(() => db.settings.get('lottery_last_draw'));
  const syncQueue = useLiveQuery(() => db.syncQueue.toArray(), []) || [];
  const allSettings = useLiveQuery(() => db.settings.toArray(), []) || [];

  const today = format(new Date(), 'yyyy-MM-dd');
  const lotteryDraw = parseLotteryLastDraw(lotterySetting?.value);

  const todayPaidByLoan = useMemo(() => {
    const serverPayments = allSettings.find(s => s.key === paymentsTodaySettingKey(today))?.value as any[] | undefined;
    const serverPaymentsToday = serverPayments?.filter((p: any) => {
      const collectedAt = p.collected_at || p.collectedAt;
      if (!collectedAt) return true;
      return colombiaDateFromIso(collectedAt) === today;
    });
    const mergedPayments = mergeTodayPayments(serverPaymentsToday, syncQueue, today);
    const map = new Map<string, number>();
    for (const p of mergedPayments) {
      if (p.loan_id) {
        map.set(p.loan_id, (map.get(p.loan_id) || 0) + Number(p.total_amount || 0));
      }
    }
    return map;
  }, [allSettings, syncQueue, today]);

  // Clientes que terminaron hoy su préstamo (pagaron todo o refinanciaron): cuentan como visitados
  const completedToday = useMemo(
    () => buildCompletedToday({
      serverList: allSettings.find(s => s.key === completedLoansSettingKey(today))?.value as CompletedLoanEntry[] | undefined,
      allLoans: loans,
      clients,
      today,
      lastPaymentByLoan: new Map([...todayPaidByLoan.keys()].map(id => [id, ''] as [string, string])),
    }),
    [allSettings, loans, clients, today, todayPaidByLoan]
  );

  const listRef = useRef<HTMLUListElement | null>(null);
  const scrollRestoredRef = useRef(false);

  // Guardar la posición mientras haces scroll (el evento no burbujea: se escucha en captura)
  useEffect(() => {
    const onScroll = (e: Event) => {
      const list = listRef.current;
      const target = e.target;
      if (!list || !scrollRestoredRef.current) return;
      if (!(target instanceof HTMLElement) || !target.contains(list)) return;
      try {
        localStorage.setItem(SCROLL_KEY, JSON.stringify({ date: today, top: target.scrollTop }));
      } catch { /* sin almacenamiento: no pasa nada */ }
    };
    document.addEventListener('scroll', onScroll, true);
    return () => document.removeEventListener('scroll', onScroll, true);
  }, [today]);

  // Al volver a la lista (o abrir la app el mismo día), restaurar la posición guardada
  useLayoutEffect(() => {
    if (scrollRestoredRef.current || orderedClients.length === 0) return;
    scrollRestoredRef.current = true;

    let saved: { date?: string; top?: number } | null = null;
    try { saved = JSON.parse(localStorage.getItem(SCROLL_KEY) || 'null'); } catch { saved = null; }
    if (!saved || saved.date !== today || !saved.top) return; // otro día o sin posición: arranca en el primero

    const top = saved.top;
    const apply = () => {
      const scroller = getScrollParent(listRef.current);
      if (scroller) scroller.scrollTop = top;
    };
    apply();
    requestAnimationFrame(apply); // por si el layout termina de acomodarse después
  }, [orderedClients.length, today]);

  useEffect(() => {
    if (lotteryDraw) applyLotteryDrawLocally(lotteryDraw).catch(() => { });
  }, [lotterySetting?.value]);

  // Compute stats and enrich clients with financial data
  const enrichedClients = useMemo(() => {
    return clients.map(client => {
      const winnerLoan = loans.find(l => l.client_id === client.id && isLotteryWinnerLoan(l, lotteryDraw));
      const activeLoan = loans.find(l => l.client_id === client.id && l.status === 'ACTIVO' && !isLotteryWinnerLoan(l, lotteryDraw));
      const loan = activeLoan ?? winnerLoan;

      let todayQuota = 0;
      let arrears = 0;
      let status = 'AL_DIA';
      let isTodayPaid = false;
      let todayPaidAmount = 0;
      let isAbono = false;
      let advances = 0;
      let isPrepaidToday = false;
      let isAdelantado = false;
      let hasPaymentToday = false;
      let daysExpired = 0;
      // Frecuencia/día de cobro: por defecto "diario" = se cobra hoy (toma el color del día de hoy)
      let collectionWeekday = weekdayOfDate(today);
      let isWeekly = false;
      let isCollectionDay = true;
      let nextCollectionLabel = '';

      if (winnerLoan && !activeLoan) {
        status = 'GANADOR';
      } else if (loan) {
        todayPaidAmount = todayPaidByLoan.get(loan.id) || 0;
        hasPaymentToday = todayPaidAmount > 0;

        const loanInstallments = installments.filter(i => i.loan_id === loan.id);

        const arrearsInstallments = loanInstallments.filter(i =>
          i.scheduled_date < today &&
          ['PENDIENTE', 'PARCIAL', 'ATRASADA'].includes(i.status)
        );
        arrears = arrearsInstallments.reduce((sum, i) => sum + Number(i.balance || 0), 0);

        // Cuotas futuras ya pagadas (días adelantados).
        // Regla: los domingos no tienen cobros, por eso:
        //   - Si HOY es lunes–sábado: las cuotas de domingo NO cuentan como adelanto.
        //   - Si HOY es domingo: las cuotas de domingo SÍ cuentan (el contexto es dominical).
        const isTodaySunday = new Date(today + 'T12:00:00').getDay() === 0;
        advances = loanInstallments.filter(i => {
          if (i.scheduled_date <= today) return false;
          const isPaid = Number(i.balance || 0) <= 0 || ['PAGADA', 'PAGADA_ANTICIPADAMENTE'].includes(i.status);
          if (!isPaid) return false;
          // Cuando hoy NO es domingo, excluir cuotas que caigan en domingo
          if (!isTodaySunday) {
            const dayOfWeek = new Date(i.scheduled_date + 'T12:00:00').getDay();
            if (dayOfWeek === 0) return false; // 0 = domingo
          }
          return true;
        }).length;

        const todayInstallment = loanInstallments.find(i => i.scheduled_date === today);
        const loanEnded = loan.end_date && loan.end_date < today;
        // Préstamo vencido: ya pasó su fecha final y el cliente sigue debiendo (activo)
        if (activeLoan) daysExpired = calcDaysExpired(loan.end_date, today);
        // Usar el balance real de la cuota; si no hay cuota y el préstamo ya terminó, mostrar 0.
        todayQuota = loan.start_date > today
          ? 0
          : (todayInstallment ? Number(todayInstallment.balance || 0) : (loanEnded ? 0 : Number(loan.daily_installment || 0)));

        isTodayPaid = !!(todayInstallment && (Number(todayInstallment.balance || 0) <= 0 || ['PAGADA', 'PAGADA_ANTICIPADAMENTE'].includes(todayInstallment.status)));
        const isFutureStart = loan.start_date > today;

        // ¿La cuota de hoy fue pagada antes de hoy (anticipadamente)?
        // Aplica independientemente de si hoy es domingo o no.
        isPrepaidToday = !!(
          isTodayPaid &&
          (todayInstallment?.status === 'PAGADA_ANTICIPADAMENTE' || (todayInstallment?.paid_date && todayInstallment.paid_date < today))
        );

        // Cobro semanal: las cuotas siguen siendo diarias, pero solo se cobra en su día.
        // Ese día "Hoy" es lo acumulado de la semana; los demás días no hay cuota de hoy y
        // el atraso solo cuenta lo que ya debió pagar en una visita anterior.
        const snap = scheduleSnapshot(loan, loanInstallments, today);
        collectionWeekday = snap.weekday;
        isWeekly = snap.weekly;
        isCollectionDay = snap.isCollectionDay;
        if (snap.weekly) {
          nextCollectionLabel = snap.nextDate ? formatCollectionDate(snap.nextDate) : '';
          arrears = snap.arrears;
          todayQuota = loan.start_date > today ? 0 : snap.dueQuota;
          isTodayPaid = snap.isCollectionDay && snap.windowPaid;
          // Semana saldada sin que hoy haya habido cobro = ya la había pagado antes
          isPrepaidToday = isTodayPaid && !hasPaymentToday;
        }

        // Es abono si pagó hoy pero la cuota de hoy no quedó completamente saldada
        isAbono = hasPaymentToday && !isTodayPaid;
        isAdelantado = advances > 0 || (isPrepaidToday && !hasPaymentToday);
        const isVisited = isTodayPaid || hasPaymentToday;

        if (isFutureStart && !hasPaymentToday) {
          status = 'NUEVO';
        } else if (hasPaymentToday) {
          status = 'VISITADO';
        } else if (isAdelantado) {
          status = 'ADELANTADO';
        } else if (isVisited) {
          status = 'VISITADO';
        } else if (arrears > 0) {
          status = 'ATRASADO';
        }
      }

      return {
        ...client,
        todayQuota,
        arrears,
        advances,
        isPrepaidToday,
        isAdelantado,
        daysExpired,
        status,
        isTodayPaid,
        hasPaymentToday,
        todayPaidAmount,
        isAbono,
        raffleNumber: winnerLoan?.raffle_number ?? loan?.raffle_number,
        collectionWeekday,
        isWeekly,
        isCollectionDay,
        nextCollectionLabel,
        avatarUrl: client.photo_face_url
      };
    })
      .filter(c => {
        // Ocultar clientes que ya no tienen préstamo activo ni son ganadores del sorteo.
        // Cuando un pago cierra el préstamo (saldo 0 → CANCELADO), el cliente desaparece de
        // la lista de inmediato, sin esperar la sincronización del día siguiente.
        const hasActiveLoan = loans.some(
          l => l.client_id === c.id && l.status === 'ACTIVO'
        );
        const isWinner = loans.some(
          l => l.client_id === c.id && isLotteryWinnerLoan(l, lotteryDraw)
        );
        return hasActiveLoan || isWinner;
      });
  }, [clients, loans, installments, today, lotteryDraw, todayPaidByLoan]);

  // Ruta completa en su orden personalizado (usar sortByRouteOrder para lógica consistente)
  const fullSortedClients = useMemo(() => {
    return sortByRouteOrder(enrichedClients);
  }, [enrichedClients]);

  // Número de cada cliente según su lugar en la ruta completa: no cambia al buscar,
  // así el cobrador ve siempre la posición real del cliente en su recorrido.
  const positionById = useMemo(() => {
    const map = new Map<string, number>();
    fullSortedClients.forEach((c, i) => map.set(c.id, i + 1));
    return map;
  }, [fullSortedClients]);

  // Clientes en espera que pertenecen a la ruta de este cobrador
  const esperasDeLaRuta = useMemo(
    () => clientesEnEspera.filter(e => positionById.has(e.clienteId)),
    [clientesEnEspera, positionById]
  );
  const esperaPorCliente = useMemo(
    () => new Map(esperasDeLaRuta.map(e => [e.clienteId, e] as const)),
    [esperasDeLaRuta]
  );

  // Si ya se le cobró algo hoy al cliente, deja de estar en espera
  useEffect(() => {
    for (const espera of clientesEnEspera) {
      const cliente = enrichedClients.find(c => c.id === espera.clienteId);
      if (cliente?.hasPaymentToday) quitarClienteDeEspera(espera.clienteId);
    }
  }, [enrichedClients, clientesEnEspera]);

  // La búsqueda solo filtra lo que se muestra; no altera el orden ni la numeración
  const sortedClients = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return fullSortedClients;
    return fullSortedClients.filter(c => c.full_name.toLowerCase().includes(term));
  }, [fullSortedClients, searchTerm]);

  useEffect(() => {
    if (!isReordering) {
      setOrderedClients(sortedClients);
    }
  }, [sortedClients, isReordering]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setOrderedClients((items) => {
        const oldIndex = items.findIndex(i => i.id === active.id);
        const newIndex = items.findIndex(i => i.id === over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  }

  /** Mueve un cliente a la posición escrita (1 = primero) sin tener que arrastrarlo por toda la lista. */
  async function moveClientTo(clientId: string) {
    const current = orderedClients.findIndex(c => c.id === clientId);
    if (current < 0) return;
    const total = orderedClients.length;
    const answer = window.prompt(
      `${orderedClients[current].full_name}\nPosición actual: ${current + 1}\n¿A qué posición lo quieres mover? (1 a ${total})`,
      String(current + 1)
    );
    if (answer === null) return;
    const target = parseInt(answer.trim(), 10);
    if (!Number.isFinite(target) || target < 1 || target > total) {
      toast.error(`Escribe un número entre 1 y ${total}`);
      return;
    }
    if (target - 1 === current) return;
    setOrderedClients(items => arrayMove(items, current, target - 1));
    // Deja el cliente movido a la vista en su nueva posición
    setTimeout(() => {
      document.getElementById(`route-client-${clientId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 50);
  }

  async function saveOrder() {
    try {
      const updates = orderedClients
        .map((c, i) => ({ id: c.id, route_order: i }));
      if (updates.length === 0) {
        setIsReordering(false);
        return;
      }

      await db.transaction('rw', db.clients, db.syncQueue, async () => {
        for (const update of updates) {
          await db.clients.update(update.id, { route_order: update.route_order });
        }

        await db.syncQueue.add({
          operation_id: uuidv4(),
          operation_type: 'UPDATE_CLIENT_ORDERS' as any,
          payload: { updates },
          status: 'pending',
          local_timestamp: new Date().toISOString(),
          retry_count: 0
        });
      });

      setIsReordering(false);
      toast.success('Orden guardado');
      if (isOnline) {
        SyncService.pushPendingOperations().catch(console.error);
      }
    } catch (e) {
      toast.error('Error al guardar el orden');
    }
  }

  // Visitado = el cobrador le cobró algo hoy. Los adelantados (cuota de hoy pagada de días anteriores,
  // sin cobro hoy) no cuentan como visitados ni como pendientes: tienen su propio botón/modal.
  const baseVisited = sortedClients.filter(c => c.hasPaymentToday);
  const baseNew = sortedClients.filter(c => c.status === 'NUEVO');
  const arrearsCount = sortedClients.filter(c => c.status === 'ATRASADO').length;
  const winnerCount = sortedClients.filter(c => c.status === 'GANADOR').length;
  // Con búsqueda activa se muestran los números de la lista filtrada, sin sumar los terminados
  const counts = searchTerm
    ? { total: sortedClients.length, visited: baseVisited.length, newCount: baseNew.length }
    : countWithCompleted(
      { total: sortedClients.length, visited: baseVisited.length, newCount: baseNew.length },
      completedToday,
      {
        route: new Set(sortedClients.map(c => c.id)),
        visited: new Set(baseVisited.map(c => c.id)),
        fresh: new Set(baseNew.map(c => c.id)),
      }
    );
  const totalClients = counts.total;
  const visitedCount = counts.visited;
  const newCount = counts.newCount;
  const pendingCount = sortedClients.filter(
    c => !['NUEVO', 'GANADOR', 'ADELANTADO', 'VISITADO'].includes(c.status)
  ).length;

  return (
    <div className="flex flex-col h-full bg-slate-50">
      {/* Header */}
      <header className="bg-white px-4 py-3 border-b border-slate-100 sticky top-0 z-10">
        <div className="flex justify-between items-center mb-4">
          <button className="p-2 -ml-2 text-slate-600">
            <Menu className="w-6 h-6" />
          </button>
          <h1 className="text-lg font-bold text-slate-800">Mi Ruta</h1>
          <div className="flex -mr-2">
            {isReordering ? (
              <button onClick={saveOrder} className="p-2 text-brand-600 flex items-center">
                <Save className="w-5 h-5 mr-1" />
                <span className="text-sm font-semibold">Guardar</span>
              </button>
            ) : (
              <button
                onClick={() => {
                  if (searchTerm) {
                    toast('Borra la búsqueda para ordenar la ruta completa');
                    return;
                  }
                  setIsReordering(true);
                }}
                className="p-2 text-slate-600"
                title="Ordenar ruta"
              >
                <Settings2 className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-slate-400" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="block w-full pl-10 pr-3 py-2.5 border-none rounded-xl bg-slate-100 text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-shadow"
            placeholder="Buscar cliente..."
          />
        </div>
      </header>

      {/* Stats row */}
      <div className="flex justify-between px-4 py-3 bg-white border-b border-slate-100">
        <div className="text-center">
          <p className="text-brand-600 font-bold text-lg leading-none">{totalClients}</p>
          <p className="text-[10px] text-slate-400 uppercase font-semibold mt-1">Clientes</p>
        </div>
        <div className="w-px h-8 bg-slate-100"></div>
        <div className="text-center">
          <p className="text-emerald-500 font-bold text-lg leading-none">{visitedCount}</p>
          <p className="text-[10px] text-slate-400 uppercase font-semibold mt-1">Visitados</p>
        </div>
        <div className="w-px h-8 bg-slate-100"></div>
        <div className="text-center">
          <p className="text-orange-400 font-bold text-lg leading-none">{pendingCount}</p>
          <p className="text-[10px] text-slate-400 uppercase font-semibold mt-1">Pendientes</p>
        </div>
        <div className="w-px h-8 bg-slate-100"></div>
        <div className="text-center">
          <p className="text-rose-500 font-bold text-lg leading-none">{arrearsCount}</p>
          <p className="text-[10px] text-slate-400 uppercase font-semibold mt-1">Con atraso</p>
        </div>
      </div>

      {/* Recordatorio de clientes en espera */}
      <BannerEsperas esperas={esperasDeLaRuta} />

      {/* Client List */}
      <div className="flex-1 overflow-y-auto">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
          modifiers={[restrictToVerticalAxis]}
        >
          <ul ref={listRef} className="divide-y divide-slate-100 pb-20">
            {orderedClients.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                <p>No hay clientes para mostrar</p>
              </div>
            ) : (
              <SortableContext
                items={orderedClients.map(c => c.id)}
                strategy={verticalListSortingStrategy}
              >
                {orderedClients.map((client, index) => (
                  <SortableClientItem
                    key={client.id}
                    client={client}
                    isReordering={isReordering}
                    position={positionById.get(client.id) ?? index + 1}
                    onMoveTo={moveClientTo}
                    espera={esperaPorCliente.get(client.id)}
                  />
                ))}
              </SortableContext>
            )}
          </ul>
        </DndContext>
      </div>

      {/* Floating Action Button */}
      {/* Fijo respecto a la pantalla (no al contenido) y por encima del menú inferior (~81px) + zona segura */}
      <NavLink
        to="/loan/new"
        style={{ bottom: 'calc(6rem + env(safe-area-inset-bottom, 0px))' }}
        className="fixed right-4 w-14 h-14 bg-brand-600 rounded-full flex items-center justify-center text-white shadow-lg shadow-brand-500/40 hover:bg-brand-700 active:scale-95 transition-all z-20"
      >
        <GorroNavidad className="absolute -top-6 left-1/2 -translate-x-[44%] w-[68px] h-[54px] rotate-6" />
        <Plus className="w-7 h-7" />
      </NavLink>
    </div>
  );
}
