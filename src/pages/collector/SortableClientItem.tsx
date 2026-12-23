import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { NavLink } from 'react-router-dom';
import { User, MapPin, Trophy, GripVertical, CalendarCheck } from 'lucide-react';
import { formatCurrency, cn } from '@/lib/utils';
import { expiredLabel } from '@/lib/expiredLoan';
import { weekdayShort, weekdayStyle } from '@/lib/collectionSchedule';
import { InsigniaEspera } from '@/components/collector/BannerEsperas';
import { AvatarSanta } from '@/components/collector/AvatarSanta'; // [NAVIDAD]

export function SortableClientItem({ client, isReordering, position, onMoveTo, espera }: { client: any, isReordering: boolean, position?: number, onMoveTo?: (clientId: string) => void, espera?: { hasta: number } }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: client.id, disabled: !isReordering });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : 1,
    position: 'relative' as const,
  };

  // Cobrado hoy (pago completo o abono): se pinta toda el área en verde, además de la palomita
  const isCollected = client.status === 'VISITADO' && !isReordering;

  // Color del día de cobro: semanal = su día elegido; diario = el día de hoy
  const dayStyle = weekdayStyle(client.collectionWeekday);
  const showDayColor = !isReordering && !isCollected && client.status !== 'GANADOR';

  const Content = (
    <div className={cn(
      "flex items-center p-4",
      isReordering ? "bg-white border shadow-sm rounded-lg my-1 mx-2" : (isCollected ? "border-l-4 border-emerald-500 active:bg-emerald-200" : cn("border-l-4 active:bg-slate-100", client.status === 'GANADOR' ? "border-l-transparent" : dayStyle.stripe)),
      isDragging && "shadow-md ring-2 ring-brand-500 opacity-90"
    )}>
      {isReordering && (
        <div
          {...attributes}
          {...listeners}
          className="mr-3 text-slate-400 touch-none flex items-center justify-center p-2 -ml-2"
        >
          <GripVertical className="w-6 h-6" />
        </div>
      )}
      {isReordering && typeof position === 'number' && onMoveTo && (
        <button
          type="button"
          onClick={() => onMoveTo(client.id)}
          className="mr-3 min-w-[2.75rem] px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-sm font-bold active:bg-slate-200"
          title="Mover a otra posición"
        >
          {position}
        </button>
      )}

      {/* Número de orden en la ruta (solo lectura; al ordenar se usa el botón de arriba) */}
      {!isReordering && typeof position === 'number' && (
        <span
          className={cn(
            "mr-3 min-w-[2rem] px-1.5 py-1 rounded-lg text-center text-xs font-bold tabular-nums flex-shrink-0",
            client.status === 'VISITADO' ? "bg-emerald-200 text-emerald-800" : "bg-slate-100 text-slate-500"
          )}
          aria-label={`Posición ${position} en la ruta`}
        >
          {position}
        </span>
      )}

      {/* Avatar */}
      <div className="relative flex-shrink-0 mr-4">
        <div className={cn(
          "w-12 h-12 rounded-full overflow-hidden border-2",
          client.status === 'GANADOR' ? 'border-amber-400' :
            client.status === 'ADELANTADO' ? 'border-indigo-400 opacity-70' :
              client.status === 'VISITADO' ? (client.isAbono ? 'border-emerald-500 opacity-90' : 'border-emerald-500 opacity-50') :
                client.status === 'ATRASADO' ? 'border-rose-400' :
                  client.status === 'NUEVO' ? 'border-blue-400' : 'border-transparent'
        )}>
          {client.avatarUrl ? (
            <img src={client.avatarUrl} alt={client.full_name} className="w-full h-full object-cover" />
          ) : (
            <>
              {/* [NAVIDAD] Para volver a la normalidad, comenta AvatarSanta y descomenta el bloque de abajo */}
              <AvatarSanta />
              {/* <div className="w-full h-full bg-slate-200 flex items-center justify-center text-slate-400">
                <User className="w-6 h-6" />
              </div> */}
            </>
          )}
        </div>
        {client.status === 'GANADOR' && (
          <div className="absolute -bottom-1 -right-1 bg-amber-400 text-white rounded-full p-0.5 border-2 border-white">
            <Trophy className="w-3 h-3" />
          </div>
        )}
        {client.status === 'ADELANTADO' && (
          <div className="absolute -bottom-1 -right-1 bg-indigo-600 text-white rounded-full p-0.5 border-2 border-white">
            <CalendarCheck className="w-3 h-3" />
          </div>
        )}
        {client.status === 'VISITADO' && (
          <div className="absolute -bottom-1 -right-1 bg-emerald-500 text-white rounded-full p-0.5 border-2 border-white">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
            </svg>
          </div>
        )}
        {client.status === 'NUEVO' && (
          <div className="absolute -bottom-1 -right-1 bg-blue-500 text-white rounded-full p-0.5 border-2 border-white">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4" />
            </svg>
          </div>
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <p className={cn(
          "text-sm font-semibold truncate",
          client.status === 'VISITADO' && !client.isAbono ? "text-emerald-800" :
            client.status === 'ADELANTADO' ? "text-slate-500" :
              client.status === 'GANADOR' ? "text-amber-800" : "text-slate-800"
        )}>
          {client.full_name}
        </p>
        <p className="text-xs text-slate-500 mt-0.5 flex items-center truncate">
          <MapPin className="w-3 h-3 mr-1 flex-shrink-0" />
          {client.address}
        </p>
        {!isReordering && client.status !== 'GANADOR' && (
          <span className={cn(
            "mt-1 inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold leading-none",
            dayStyle.chip
          )}>
            {weekdayShort(client.collectionWeekday)} · {client.isWeekly ? 'Semanal' : 'Diario'}
          </span>
        )}
        {!isReordering && espera && <InsigniaEspera hasta={espera.hasta} />}
      </div>

      {/* Money */}
      {!isReordering && (
        <div className="text-right ml-3">
          {client.status === 'GANADOR' ? (
            <>
              <p className="text-xs font-bold text-amber-700">¡Ganó la lotería!</p>
              <p className="text-[10px] text-amber-600 font-semibold mt-0.5">Infórmale al cliente</p>
              {client.raffleNumber && (
                <p className="text-[10px] text-amber-700 font-semibold mt-0.5 bg-amber-50 inline-block px-1.5 py-0.5 rounded">
                  No. {client.raffleNumber}
                </p>
              )}
            </>
          ) : (
            <>
              {client.isWeekly && !client.isCollectionDay ? (
                <p className="text-xs font-medium text-slate-500">
                  Cobra: <span className="font-semibold">{client.nextCollectionLabel}</span>
                </p>
              ) : (
                <p className={cn(
                  "text-xs font-medium",
                  (client.isTodayPaid || client.status === 'ADELANTADO') ? "text-slate-400 line-through" : "text-slate-600"
                )}>
                  Hoy: <span className="font-semibold">{formatCurrency(client.todayQuota)}</span>
                </p>
              )}
              <div className="flex flex-col items-end gap-1 mt-0.5">
                {client.isAbono ? (
                  <span className="text-[10px] text-orange-700 bg-orange-100 border border-orange-200 px-1.5 py-0.5 rounded font-bold leading-none">
                    Abonó hoy: {formatCurrency(client.todayPaidAmount)}
                  </span>
                ) : client.hasPaymentToday && client.isTodayPaid ? (
                  <p className="text-[10px] text-emerald-500 font-semibold leading-none">Pagado hoy</p>
                ) : null}
                {client.advances > 0 ? (
                  <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded font-bold leading-none">
                    {client.advances} {client.advances === 1 ? 'día adelantado' : 'días adelantados'}
                  </span>
                ) : client.status === 'ADELANTADO' ? (
                  <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded font-bold leading-none">
                    Adelantado
                  </span>
                ) : null}
                {client.daysExpired > 0 && (
                  <span className="text-[10px] text-white bg-rose-600 px-1.5 py-0.5 rounded font-bold leading-none">
                    {expiredLabel(client.daysExpired)}
                  </span>
                )}
                {client.arrears > 0 ? (
                  <p className="text-[10px] text-rose-500 font-semibold bg-rose-50 px-1.5 py-0.5 rounded leading-none">
                    Atraso: {formatCurrency(client.arrears)}
                  </p>
                ) : client.status === 'NUEVO' ? (
                  <p className="text-[10px] text-blue-500 font-semibold bg-blue-50 px-1.5 py-0.5 rounded leading-none">Nuevo</p>
                ) : !client.isTodayPaid && !client.isAbono && client.status !== 'ADELANTADO' ? (
                  <p className="text-[10px] text-slate-400 leading-none mt-0.5">Al día</p>
                ) : null}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <li id={`route-client-${client.id}`} ref={setNodeRef} style={style} className={cn(
      "transition-colors",
      isCollected ? "bg-emerald-100" : (showDayColor ? dayStyle.row : "bg-white"),
      !isReordering && (isCollected ? "hover:bg-emerald-100" : "hover:brightness-95")
    )}>
      {isReordering ? (
        Content
      ) : (
        <NavLink to={`/client/${client.id}`} className="block">
          {Content}
        </NavLink>
      )}
    </li>
  );
}
