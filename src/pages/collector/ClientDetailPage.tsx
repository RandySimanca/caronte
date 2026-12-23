import { useState, useMemo, useEffect, useRef } from 'react';
import { ArrowLeft, Edit, CheckCircle2, CheckCircle, Trophy, Ticket, MessageCircle, Calendar } from 'lucide-react';
import { useNavigate, useParams, NavLink } from 'react-router-dom';
import { AvatarSanta } from '@/components/collector/AvatarSanta'; // [NAVIDAD]
import { PaymentConfirmationModal } from '@/components/payments/PaymentConfirmationModal';
import { CollectorPaymentCardModal } from '@/components/payments/CollectorPaymentCardModal';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/schema';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { pdf } from '@react-pdf/renderer';
import { ClientStatementPdf } from '@/components/reports/pdf/templates/ClientStatementPdf';
import { downloadExcel } from '@/components/reports/excel/ExcelExporter';
import { FileDown, FileSpreadsheet } from 'lucide-react';
import {
  applyLotteryDrawLocally,
  buildLotteryWinnerTellClientMessage,
  isLotteryWinnerLoan,
  parseLotteryLastDraw,
  type LotteryLastDraw,
} from '@/lib/lottery';
import { openWhatsAppWithMessage } from '@/lib/whatsapp';
import { EsperaClienteDetalle } from '@/components/collector/EsperaClienteDetalle';
import { scheduleSnapshot, weekdayLabel, weekdayStyle, formatCollectionDate } from '@/lib/collectionSchedule';
import { formatCurrency, cn } from '@/lib/utils';
import {
  obtenerFechaUltimoPago,
  textoFechaUltimoPago,
  claveUltimoPago,
  actualizarUltimoPagoDesdeServidor,
  type UltimoPagoGuardado,
} from '@/lib/ultimoPago';

export function ClientDetailPage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isCardModalOpen, setIsCardModalOpen] = useState(false);
  const [lotteryDraw, setLotteryDraw] = useState<LotteryLastDraw | null>(null);

  const today = format(new Date(), 'yyyy-MM-dd');

  // Real data from Dexie
  const client = useLiveQuery(() => (id ? db.clients.get(id) : undefined), [id]);
  const lotterySetting = useLiveQuery(() => db.settings.get('lottery_last_draw'), []);
  const loan = useLiveQuery(async () => {
    if (!id) return undefined;
    const loans = await db.loans.where('client_id').equals(id).toArray();
    const draw = parseLotteryLastDraw(lotterySetting?.value);
    const winner = loans.find(l => isLotteryWinnerLoan(l, draw));
    const activeNonWinner = loans.find(l => l.status === 'ACTIVO' && !isLotteryWinnerLoan(l, draw));
    return activeNonWinner ?? winner ?? loans.find(l => l.status === 'ACTIVO');
  }, [id, lotterySetting?.value]);
  const lookupsDone = useLiveQuery(async () => {
    if (!id) return true;
    await Promise.all([db.clients.get(id), db.loans.where('client_id').equals(id).first()]);
    return true;
  }, [id]) === true;
  const installments = useLiveQuery(
    () => loan ? db.installments.where('loan_id').equals(loan.id).toArray() : [],
    [loan?.id]
  );

  useEffect(() => {
    const draw = parseLotteryLastDraw(lotterySetting?.value);
    setLotteryDraw(draw);
    if (draw) applyLotteryDrawLocally(draw).catch(() => { });
  }, [lotterySetting?.value]);

  const isLotteryWinner = !!(
    (loan && isLotteryWinnerLoan(loan, lotteryDraw)) ||
    (id && lotteryDraw?.winner_client_ids?.includes(id))
  );
  const tellClientMessage =
    client && lotteryDraw && isLotteryWinner
      ? buildLotteryWinnerTellClientMessage(client.full_name, lotteryDraw)
      : '';

  const financialState = useMemo(() => {
    if (!loan || !installments) return null;

    // Search today's installment in ALL installments (not just pending)
    const todayInstallment = installments.find(i => i.scheduled_date === today) ?? null;

    // isPaidToday: today's installment is fully paid
    const isPaidToday = !!todayInstallment &&
      ['PAGADA', 'PAGADA_ANTICIPADAMENTE'].includes(todayInstallment.status);

    // Partial installment for today
    const todayIsPartial = todayInstallment?.status === 'PARCIAL';
    const todayPaidAmount = todayIsPartial ? Math.round(Number(todayInstallment?.paid_amount || 0)) : 0;
    const todayPartialBalance = todayIsPartial ? Math.round(Number(todayInstallment?.balance || 0)) : 0;

    // Only truly pending installments (not paid ones)
    const pending = installments.filter(i =>
      ['PENDIENTE', 'PARCIAL', 'ATRASADA'].includes(i.status)
    );

    const arrearsInstallments = pending.filter(i => i.scheduled_date < today);
    const arrears = Math.round(arrearsInstallments.reduce((sum, i) => sum + Number(i.balance || 0), 0));

    // todayQuota is 0 if already paid or if the loan hasn't started yet (starts tomorrow or later).
    // If today is partially paid, use the remaining balance to complete today's quota.
    // Si no existe cuota con fecha de hoy (el préstamo ya pasó su fecha final) NO se inventa una:
    // antes se usaba daily_installment y el total esperado superaba lo que el cliente debe.
    const todayQuota = Math.round(
      (isPaidToday || loan.start_date > today || !todayInstallment)
        ? 0
        : Number(todayInstallment.balance || 0)
    );
    const expectedTotal = todayQuota + arrears;

    // Count advance days (future installments already paid)
    const advances = installments.filter(
      i => i.scheduled_date > today && ['PAGADA', 'PAGADA_ANTICIPADAMENTE'].includes(i.status)
    ).length;

    // Total collected from this loan (sum of paid_amount across all installments)
    const totalPaid = Math.round(installments.reduce((sum, i) => sum + Number(i.paid_amount || 0), 0));

    // Saldo que aún debe el cliente: el saldo del préstamo (el mismo que ve el admin).
    // Si no está disponible, se suma lo que falta de las cuotas pendientes.
    const loanBalance = Number(loan.current_balance);
    const remainingBalance = Math.max(0, Math.round(
      Number.isFinite(loanBalance)
        ? loanBalance
        : pending.reduce((sum, i) => sum + Number(i.balance || 0), 0)
    ));

    // Fallback cuando las cuotas aún no se sincronizaron al celular:
    // si no hay cuotas pendientes locales pero el préstamo sí tiene saldo,
    // construimos un registro sintético para que el cobro pueda registrarse.
    const noInstallmentsLoaded = installments.length === 0 && remainingBalance > 0;
    const fallbackDailyInstallment = Math.round(Number(loan.daily_installment) || 0);
    const effectivePending = noInstallmentsLoaded
      ? [{
        id: `fallback-${loan.id}`,
        loan_id: loan.id,
        installment_number: 1,
        scheduled_date: today,
        status: 'PENDIENTE' as const,
        amount: fallbackDailyInstallment,
        paid_amount: 0,
        balance: remainingBalance,
      }]
      : pending;
    const effectiveTodayInstallment = noInstallmentsLoaded
      ? effectivePending[0]
      : (isPaidToday ? null : (todayInstallment ?? null));
    const effectiveTodayQuota = noInstallmentsLoaded ? Math.min(fallbackDailyInstallment, remainingBalance) : todayQuota;
    const effectiveExpectedTotal = noInstallmentsLoaded ? effectiveTodayQuota : expectedTotal;

    // Frecuencia/día de cobro. Para el cobro semanal solo se ajusta lo que se MUESTRA como
    // "cuota de hoy" y "atrasos"; el modal de cobro sigue usando los valores diarios de arriba
    // (el total esperado en el día de cobro es el mismo).
    const schedule = scheduleSnapshot(loan, installments, today);
    const display = (schedule.weekly && !noInstallmentsLoaded)
      ? { todayQuota: loan.start_date > today ? 0 : Math.round(schedule.dueQuota), arrears: Math.round(schedule.arrears) }
      : { todayQuota: effectiveTodayQuota, arrears };
    // Semana saldada en su día: tratarla como "pagado al día" aunque la cuota exacta de hoy tenga otro estado
    const weeklyClear = schedule.weekly && !noInstallmentsLoaded && schedule.isCollectionDay && schedule.windowPaid && display.arrears === 0;
    // Semanal fuera de su día: no hay cuota de hoy; está "al día" si no tiene atrasos
    const weeklyNotDue = schedule.weekly && !schedule.isCollectionDay;
    // Lo acumulado hasta hoy (lo que pagaría si decide cobrar antes de su día)
    const accumulatedToday = effectiveExpectedTotal;

    return {
      todayQuota: effectiveTodayQuota,
      arrears,
      schedule,
      display,
      weeklyClear,
      weeklyNotDue,
      accumulatedToday,
      advances,
      expectedTotal: effectiveExpectedTotal,
      pendingInstallments: effectivePending,
      // Pass null as todayInstallment when already paid so modal won't try to re-apply it
      todayInstallment: effectiveTodayInstallment,
      isPaidToday: noInstallmentsLoaded ? false : isPaidToday,
      totalPaid,
      remainingBalance,
      todayIsPartial: noInstallmentsLoaded ? false : todayIsPartial,
      todayPaidAmount: noInstallmentsLoaded ? 0 : todayPaidAmount,
      todayPartialBalance: noInstallmentsLoaded ? 0 : todayPartialBalance,
      noInstallmentsLoaded,
    };
  }, [loan, installments, today]);

  // Fecha del último pago del préstamo (debe ir antes de cualquier return anticipado)
  const fechaCuotas = useMemo(
    () => obtenerFechaUltimoPago(installments ?? []),
    [installments]
  );
  // Último pago recordado en el celular (con su valor); se refresca desde el servidor si hay internet
  const ultimoPagoGuardado = useLiveQuery(
    async () => (loan?.id ? (await db.settings.get(claveUltimoPago(loan.id)))?.value as UltimoPagoGuardado | undefined : undefined),
    [loan?.id]
  );
  useEffect(() => {
    if (loan?.id) actualizarUltimoPagoDesdeServidor(loan.id);
  }, [loan?.id]);
  // Se muestra la fecha más reciente; el valor solo si corresponde a esa misma fecha
  const fechaUltimoPago = [fechaCuotas, ultimoPagoGuardado?.fecha]
    .filter((f): f is string => !!f)
    .sort()
    .pop() ?? null;
  const valorUltimoPago =
    fechaUltimoPago && ultimoPagoGuardado?.fecha === fechaUltimoPago && ultimoPagoGuardado.monto > 0
      ? ultimoPagoGuardado.monto
      : null;

  // Mientras el modal de cobro está abierto usamos una "foto" de loan/financialState tomada
  // antes de cobrar: al guardar, Dexie cambia el préstamo (incluso a CANCELADO si el saldo
  // llega a 0) y sin esto el modal se desmontaría antes de mostrar el panel de WhatsApp.
  const paymentModalDataRef = useRef<{ loan: NonNullable<typeof loan>; financialState: NonNullable<typeof financialState> } | null>(null);
  if (!isPaymentModalOpen) {
    paymentModalDataRef.current = loan && financialState ? { loan, financialState } : null;
  }
  const paymentModalData = paymentModalDataRef.current;

  const paymentModal = paymentModalData && !isLotteryWinner ? (
    <PaymentConfirmationModal
      isOpen={isPaymentModalOpen}
      onClose={() => setIsPaymentModalOpen(false)}
      onPaymentSaved={() => navigate('/route', { replace: true })}
      clientId={client?.id ?? ''}
      clientName={client?.full_name ?? ''}
      clientDocument={client?.document_id ?? ''}
      clientAvatarUrl={client?.photo_face_url ?? null}
      clientPhone={client?.phone ?? null}
      loan={paymentModalData.loan}
      financialState={paymentModalData.financialState}
    />
  ) : null;

  const exportPdf = async () => {
    if (!client || !loan || !installments) return;
    try {
      toast.loading('Generando PDF...', { id: 'pdf' });
      const blob = await pdf(<ClientStatementPdf
        client={client as any}
        loan={loan}
        installments={installments}
        payments={[]}
      />).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Estado_Cuenta_${client.full_name}.pdf`;
      link.click();
      toast.success('PDF generado exitosamente', { id: 'pdf' });
    } catch (error) {
      toast.error('Error al generar PDF', { id: 'pdf' });
    }
  };

  const exportExcel = () => {
    if (!client || !loan || !installments) return;
    try {
      downloadExcel([
        {
          sheetName: 'Resumen', data: [
            { Concepto: 'Monto Solicitado', Valor: loan.amount_requested },
            { Concepto: 'Obligación Total', Valor: loan.initial_obligation },
            { Concepto: 'Cuota Diaria', Valor: loan.daily_installment },
            { Concepto: 'Plazo (días)', Valor: loan.term_days },
            { Concepto: 'Estado', Valor: loan.status }
          ]
        },
        {
          sheetName: 'Historial de Cuotas', data: installments.map(i => ({
            Numero: i.installment_number,
            Fecha: i.scheduled_date,
            Estado: i.status === 'PAGADA_ANTICIPADAMENTE' ? 'ANTICIPADA' : i.status,
            Pagado: i.paid_amount || 0,
            SaldoCuota: i.balance
          }))
        }
      ], `Estado_Cuenta_${client.full_name}`);
      toast.success('Excel generado exitosamente');
    } catch (error) {
      toast.error('Error al generar Excel');
    }
  };

  if (!lookupsDone) {
    return (
      <div className="flex flex-col h-full bg-slate-50">
        <header className="bg-white px-4 py-3 border-b border-slate-100 flex items-center">
          <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-slate-600">
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h1 className="text-lg font-bold text-slate-800 ml-2">Detalle del Cliente</h1>
        </header>
        <div className="flex-1 flex items-center justify-center text-slate-400">
          <p>Cargando información del cliente...</p>
        </div>
      </div>
    );
  }

  if (!client) {
    return (
      <div className="flex flex-col h-full bg-slate-50">
        <header className="bg-white px-4 py-3 border-b border-slate-100 flex items-center">
          <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-slate-600">
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h1 className="text-lg font-bold text-slate-800 ml-2">Detalle del Cliente</h1>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center text-slate-500 px-6 text-center">
          <p className="font-semibold text-slate-700">No se encontró el cliente en este celular.</p>
          <p className="text-sm mt-2">Si acabas de sincronizar, vuelve a la ruta e inténtalo de nuevo.</p>
        </div>
      </div>
    );
  }

  if (!loan && !isLotteryWinner) {
    return (
      <div className="flex flex-col h-full bg-slate-50">
        <header className="bg-white px-4 py-3 border-b border-slate-100 flex items-center">
          <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-slate-600">
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h1 className="text-lg font-bold text-slate-800 ml-2">Detalle del Cliente</h1>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center text-slate-500 px-6 text-center">
          <p className="font-semibold text-slate-800">{client.full_name}</p>
          <p className="text-sm mt-2">Este cliente no tiene un préstamo activo en el celular.</p>
          <p className="text-xs mt-1 text-slate-400">Si lo creaste sin conexión, espera a que termine la sincronización o pulsa Sincronizar en el inicio.</p>
          <NavLink
            to={`/loan/new?client=${client.id}`}
            className="mt-6 px-5 py-3 bg-brand-600 text-white text-sm font-bold rounded-xl shadow-md shadow-brand-500/30 active:scale-95 transition-all"
          >
            Nuevo préstamo para este cliente
          </NavLink>
        </div>
        {isPaymentModalOpen && paymentModal}
      </div>
    );
  }

  const isPaidAndClear = financialState?.schedule.weekly
    ? !!financialState.weeklyClear
    : financialState?.isPaidToday && financialState?.arrears === 0;

  return (
    <div className="flex flex-col h-full bg-slate-50">
      {/* Header */}
      <header className="bg-white px-4 py-3 border-b border-slate-100 sticky top-0 z-10 flex justify-between items-center">
        <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-slate-600">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="text-lg font-bold text-slate-800">Detalle del Cliente</h1>
        <div className="flex items-center">
          <NavLink to={`/client/${id}/edit`} className="p-2 -mr-2 text-slate-600">
            <Edit className="w-5 h-5" />
          </NavLink>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {isLotteryWinner && lotteryDraw && (
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-yellow-400 via-amber-500 to-orange-500 p-4 shadow-lg">
            <div className="relative space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-full bg-white/25 flex items-center justify-center flex-shrink-0">
                  <Trophy className="w-6 h-6 text-white" />
                </div>
                <div>
                  <p className="font-black text-white text-lg leading-tight">¡Este cliente ganó la lotería!</p>
                  <p className="text-yellow-50 text-sm mt-1 font-semibold">
                    Indícale al cliente que ganó. Su deuda quedó en cero y hoy no se cobra.
                  </p>
                </div>
              </div>
              {lotteryDraw.winning_number && (
                <div className="flex items-center gap-2 bg-white/20 rounded-xl px-3 py-2 w-fit">
                  <Ticket className="w-4 h-4 text-white" />
                  <span className="text-white font-black text-xl tracking-widest">{lotteryDraw.winning_number}</span>
                </div>
              )}
              <div className="bg-white/95 rounded-xl p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700 mb-1">Dile al cliente:</p>
                <p className="text-sm text-slate-800 leading-snug">{tellClientMessage}</p>
              </div>
              {client.phone && (
                <button
                  type="button"
                  onClick={() => {
                    const sent = openWhatsAppWithMessage(client.phone, tellClientMessage);
                    if (!sent) toast.error('El cliente no tiene un teléfono válido.');
                  }}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-[#25D366] text-white font-bold text-sm"
                >
                  <MessageCircle className="w-4 h-4" />
                  Avisar por WhatsApp
                </button>
              )}
            </div>
          </div>
        )}

        {/* Client Profile Card */}
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex items-center">
          {client.photo_face_url ? (
            <img src={client.photo_face_url} alt={client.full_name} className="w-16 h-16 rounded-full border border-slate-200 mr-4 object-cover" />
          ) : (
            <>
              {/* [NAVIDAD] Para volver a la normalidad, comenta este div y descomenta el bloque de abajo */}
              <div className="w-16 h-16 rounded-full border border-slate-200 mr-4 overflow-hidden shrink-0">
                <AvatarSanta />
              </div>
              {/* <div className="w-16 h-16 rounded-full bg-slate-200 border border-slate-200 mr-4 flex items-center justify-center text-slate-500 text-2xl font-bold">
                {client.full_name.charAt(0).toUpperCase()}
              </div> */}
            </>
          )}
          <div>
            <h2 className="text-lg font-bold text-slate-900 leading-tight">{client.full_name}</h2>
            {client.document_id && <p className="text-xs text-slate-500 mt-1">CC {client.document_id}</p>}
            {client.phone && <p className="text-xs text-slate-500">Cel: {client.phone}</p>}
            {client.address && <p className="text-xs text-slate-500">{client.address}</p>}
          </div>
        </div>

        {loan && (
          <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="font-bold text-slate-800">
                  {isLotteryWinner ? 'Préstamo cancelado por boleta' : 'Préstamo Activo'}
                </h3>
                <p className="text-xs text-slate-500">Iniciado: {loan.start_date}</p>
              </div>
              {isLotteryWinner ? (
                <div className="flex items-center text-xs font-medium text-amber-800 bg-amber-100 px-2 py-1 rounded-full">
                  <Trophy className="w-3 h-3 mr-1" />
                  GANADOR
                </div>
              ) : (
                <div className="flex items-center text-xs font-medium text-emerald-600 bg-emerald-50 px-2 py-1 rounded-full">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  {loan.status}
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Monto solicitado</span>
                <span className="font-semibold text-slate-900">{formatCurrency(loan.amount_requested)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Obligación total (+20%)</span>
                <span className="font-bold text-slate-900">{formatCurrency(loan.initial_obligation)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Plazo</span>
                <span className="font-semibold text-slate-900">{loan.term_days} días</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Cuota diaria</span>
                <span className="font-semibold text-slate-900">{formatCurrency(loan.daily_installment)}</span>
              </div>
              {!isLotteryWinner && (
                <div className="flex justify-between items-center">
                  <span className="text-slate-500">Último pago</span>
                  <span className={cn('font-semibold', fechaUltimoPago ? 'text-slate-900' : 'text-slate-400')}>
                    {fechaUltimoPago ? textoFechaUltimoPago(fechaUltimoPago, today) : 'Sin pagos aún'}
                  </span>
                </div>
              )}
              {!isLotteryWinner && valorUltimoPago !== null && (
                <div className="flex justify-between items-center">
                  <span className="text-slate-500">Valor del último pago</span>
                  <span className="font-bold text-emerald-600">{formatCurrency(valorUltimoPago)}</span>
                </div>
              )}
              {((loan.sundays_prepaid_count ?? 0) > 0 || (loan.sundays_prepaid_amount ?? 0) > 0) && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Domingos descontados</span>
                  <span className="font-semibold text-slate-900">
                    {loan.sundays_prepaid_count} ({formatCurrency(loan.sundays_prepaid_amount)})
                  </span>
                </div>
              )}
              {Boolean((loan.raffle_number && loan.raffle_number.trim() !== '') || (loan.receipt_fee ?? 0) > 0) && (
                <div className="flex justify-between">
                  <span className="text-slate-500">
                    Boleta{loan.raffle_number && (
                      <span className="ml-1 font-bold text-purple-600">No. {loan.raffle_number}</span>
                    )}
                  </span>
                  <span className="font-semibold text-slate-900">{formatCurrency(loan.receipt_fee)}</span>
                </div>
              )}
              <div className="pt-2 mt-2 border-t border-slate-100 flex justify-between items-center">
                <span className="text-slate-600 font-medium">Dinero entregado</span>
                <span className="font-bold text-emerald-600 text-lg">{formatCurrency(loan.amount_delivered)}</span>
              </div>

              {/* Boton de Registrar Cobro y Cobro adicional si ya se realizo el cobro de la cuota */}
              <button
                onClick={() => setIsPaymentModalOpen(true)}
                className={
                  isPaidAndClear
                    ? "w-full bg-slate-100 hover:bg-slate-200 text-slate-600 font-semibold py-3.5 rounded-xl transition-all active:scale-[0.98]"
                    : "w-full bg-brand-600 hover:bg-brand-700 active:scale-[0.98] transition-all text-white font-bold py-3.5 rounded-xl shadow-md shadow-brand-500/30"
                }
              >
                {isPaidAndClear ? 'Registrar cobro adicional' : 'Registrar Cobro'}
              </button>

              {!isPaidAndClear && (
                <EsperaClienteDetalle clienteId={client.id} nombreCliente={client.full_name} />
              )}

            </div>
          </div>
        )}

        {financialState && !isLotteryWinner && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-4">
            {/* Aviso cuando las cuotas no se han sincronizado */}
            {(financialState as any).noInstallmentsLoaded && (
              <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 flex items-start gap-2">
                <span className="text-amber-500 text-base mt-0.5">⚠</span>
                <div>
                  <p className="text-xs font-bold text-amber-800">Cuotas no sincronizadas</p>
                  <p className="text-xs text-amber-700 mt-0.5">Las cuotas de este préstamo aún no llegaron al celular. Sincroniza para ver el historial completo. El cobro se puede registrar igualmente.</p>
                </div>
              </div>
            )}
            {isPaidAndClear ? (
              <div className="flex flex-col items-center py-4 mb-4">
                <div className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center mb-3">
                  <CheckCircle className="w-9 h-9 text-emerald-500" />
                </div>
                <p className="font-bold text-emerald-700 text-lg">¡Pagado al día!</p>
                <p className="text-xs text-slate-500 mt-1">La cuota de hoy ya fue cobrada correctamente.</p>
                {financialState.advances > 0 && (
                  <p className="text-xs text-brand-600 font-semibold mt-2 bg-brand-50 px-3 py-1 rounded-full">
                    {financialState.advances} día{financialState.advances !== 1 ? 's' : ''} adelantado{financialState.advances !== 1 ? 's' : ''}
                  </p>
                )}
              </div>
            ) : (
              <>
                {financialState.schedule.weekly && (
                  <div className={cn(
                    'mb-3 rounded-xl border p-3 text-sm',
                    weekdayStyle(financialState.schedule.weekday).chip
                  )}>
                    {financialState.schedule.isCollectionDay ? (
                      <p className="font-bold">Hoy le toca cobro semanal ({weekdayLabel(financialState.schedule.weekday)})</p>
                    ) : (
                      <>
                        <p className="font-bold">Hoy no le toca cobro</p>
                        <p className="text-xs mt-0.5">
                          Cobro semanal: {weekdayLabel(financialState.schedule.weekday)}. Próximo cobro: {financialState.schedule.nextDate ? formatCollectionDate(financialState.schedule.nextDate) : ''}.
                          {' '}Acumulado a hoy: {formatCurrency(financialState.accumulatedToday)}.
                        </p>
                      </>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2 mb-3">
                  <div className="text-center p-2 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-[10px] uppercase text-slate-500 font-semibold mb-1">{financialState.schedule.weekly && financialState.schedule.isCollectionDay ? 'Cobro de la semana' : 'Cuota de hoy'}</p>
                    <p className="text-sm font-bold text-brand-600">{formatCurrency(financialState.display.todayQuota)}</p>
                  </div>
                  <div className="text-center p-2 rounded-xl bg-rose-50 border border-rose-100">
                    <p className="text-[10px] uppercase text-rose-500 font-semibold mb-1">Atrasos</p>
                    <p className="text-sm font-bold text-rose-600">{formatCurrency(financialState.display.arrears)}</p>
                  </div>
                  <div className="text-center p-2 rounded-xl bg-emerald-50 border border-emerald-100">
                    <p className="text-[10px] uppercase text-emerald-600 font-semibold mb-1">Adelantos</p>
                    <p className="text-sm font-bold text-emerald-600">{financialState.advances} día{financialState.advances !== 1 ? 's' : ''}</p>
                  </div>
                </div>

                {/* Partial installment alert */}
                {financialState.todayIsPartial && (
                  <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <p className="text-[10px] uppercase font-bold text-amber-700 mb-2">⚠ Cuota de hoy — Pago parcial</p>
                    <div className="flex justify-between text-sm">
                      <span className="text-slate-600">Ya entregó</span>
                      <span className="font-bold text-emerald-700">{formatCurrency(financialState.todayPaidAmount)}</span>
                    </div>
                    <div className="flex justify-between text-sm mt-1">
                      <span className="text-slate-600">Le falta</span>
                      <span className="font-bold text-rose-600">{formatCurrency(financialState.todayPartialBalance)}</span>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Total collected from client */}
            <div className="flex justify-between items-center py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-100 mb-2">
              <span className="text-xs text-slate-500 font-semibold uppercase tracking-wide">Total pagado por el cliente</span>
              <span className="font-bold text-slate-800 text-sm">{formatCurrency(financialState.totalPaid)}</span>
            </div>

            {/* Saldo que debe el cliente */}
            <div className={`flex justify-between items-center py-2.5 px-3 rounded-xl border mb-3 ${financialState.remainingBalance > 0 ? 'bg-rose-50 border-rose-100' : 'bg-emerald-50 border-emerald-100'
              }`}>
              <span className={`text-xs font-semibold uppercase tracking-wide ${financialState.remainingBalance > 0 ? 'text-rose-600' : 'text-emerald-600'
                }`}>Saldo que debe el cliente</span>
              <span className={`font-bold text-sm ${financialState.remainingBalance > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}>{formatCurrency(financialState.remainingBalance)}</span>
            </div>

            {/* Boton de las Tarjetas de pago */}
            <button
              onClick={() => setIsCardModalOpen(true)}
              className="mt-4 w-full flex items-center justify-center gap-2 py-2.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 font-bold rounded-xl transition-colors text-sm"
            >
              <Calendar className="w-4 h-4" />
              Ver Tarjeta de Cobros
            </button>

            {loan && loan.status === 'ACTIVO' && (
              <NavLink
                to={`/loan/new?client=${client.id}`}
                className="mt-3 w-full flex items-center justify-center py-3 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-bold rounded-xl transition-colors text-sm"
              >
                Refinanciar (nuevo préstamo)
              </NavLink>
            )}

            <div className="flex gap-3 mt-4">
              <button
                onClick={exportPdf}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 font-bold rounded-xl transition-colors text-sm"
              >
                <FileDown className="w-4 h-4" />
                Exportar PDF
              </button>
              <button
                onClick={exportExcel}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 font-bold rounded-xl transition-colors text-sm"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Exportar Excel
              </button>
            </div>
          </div>
        )}
      </div>

      {paymentModal}

      {loan && (
        <CollectorPaymentCardModal
          isOpen={isCardModalOpen}
          onClose={() => setIsCardModalOpen(false)}
          loanId={loan.id}
        />
      )}
    </div>
  );
}
