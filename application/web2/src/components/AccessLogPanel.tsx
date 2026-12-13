// Auditoría de accesos: cada CheckAccess (PERMIT o DENY) queda en el ledger
// con su motivo y con el recurso puntual que se pidió — nada se evalúa sin
// dejar rastro, y el rastro dice CUÁL recurso, no solo de qué tipo era.
//
// Es la portada de la consola: el informe (marca.tex) presenta el registro de
// accesos como la pantalla principal del producto, y esta vista sigue su
// maqueta (imagenes/marca/medambar-aplicacion.svg): título y frase de confianza
// fuera de la tabla, columnas Fecha · Institución · Recurso · Resultado, y el
// resultado como punto + palabra, con el motivo al lado cuando se deniega.
import { useState } from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { fmtFecha, hrefActivo, orgByMsp, shortHash, useFetch } from '../api'
import type { AccessLog } from '../types'
import { Columnas, EmptyRow, OrgName, Panel, Result, enlaceActivo, labelCls, thCls } from '../ui'
import { Label } from '@/components/ui/label'
import Dropdown from './Dropdown'

type Filtro = 'todas' | 'PERMIT' | 'DENY'

const COLUMNAS = ['Fecha y hora', 'Institución solicitante', 'Recurso FHIR', 'Resultado', 'Paciente (hash)', 'Transacción']
const ANCHOS = ['175px', '210px', '210px', null, '130px', '120px']
const td = 'px-3 py-3 align-top whitespace-normal break-words'

// Como en la maqueta: "Permitido" o "Denegado: motivo", con el punto delante.
// El motivo de un permitido queda en el title (casi siempre "consentimiento
// vigente" y repetirlo en cada fila es ruido).
function Resultado({ log }: { log: AccessLog }) {
  const permitido = log.Decision === 'PERMIT'
  return (
    <span title={log.Reason || undefined} className="flex items-start gap-1.5 text-[13px]">
      <span aria-hidden="true" className={cn('mt-[5px] size-2 flex-none rounded-full', permitido ? 'bg-verifica' : 'bg-alerta')} />
      <span>
        <span className="font-medium">{permitido ? 'Permitido' : 'Denegado'}</span>
        {!permitido && log.Reason && <>: {log.Reason}</>}
      </span>
    </span>
  )
}

const Recurso = ({ log }: { log: AccessLog }) => (
  <div className="flex flex-col gap-0.5">
    {log.FhirResourceID
      ? <a className={cn(enlaceActivo, 'max-w-full self-start truncate')} href={hrefActivo(log.FhirResourceID)} title={log.FhirResourceID}><code>{log.FhirResourceID}</code></a>
      : <span>—</span>}
    <span className="text-xs text-muted-foreground">{log.ResourceType}</span>
  </div>
)

export default function AccessLogPanel({ tick }: { tick: number }) {
  const { data: logs, error } = useFetch<AccessLog[]>('/access-logs', { tick })
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [institucion, setInstitucion] = useState('')

  const sorted = logs ? [...logs].sort((a, b) => b.Timestamp.localeCompare(a.Timestamp)) : null
  const delSolicitante = sorted?.filter((l) => !institucion || l.RequesterOrg === institucion) ?? null
  const visibles = delSolicitante?.filter((l) => filtro === 'todas' || l.Decision === filtro) ?? null

  // Los conteos respetan el filtro de institución, así los tres botones suman
  // lo que se está mirando.
  const cuenta = {
    todas: delSolicitante?.length ?? 0,
    PERMIT: delSolicitante?.filter((l) => l.Decision === 'PERMIT').length ?? 0,
    DENY: delSolicitante?.filter((l) => l.Decision === 'DENY').length ?? 0,
  }
  const solicitantes = [...new Set((logs ?? []).map((l) => l.RequesterOrg))]
    .map((msp) => ({ value: msp, label: orgByMsp(msp).label }))
    .sort((a, b) => a.label.localeCompare(b.label))

  const opciones: [Filtro, string, string | null][] = [
    ['todas', 'Todos', null],
    ['PERMIT', 'Permitidos', 'bg-verifica'],
    ['DENY', 'Denegados', 'bg-alerta'],
  ]

  const vacio = !sorted
    ? (error ? null : 'Cargando…')
    : sorted.length === 0
      ? 'Todavía no hay pedidos de acceso. Se registran cuando una institución pide acceso desde la ficha de un activo.'
      : visibles?.length === 0
        ? 'Ningún pedido coincide con los filtros.'
        : null

  return (
    <section aria-labelledby="titulo-auditoria" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-1">
        <div className="max-w-[72ch]">
          <h2 id="titulo-auditoria" className="text-[26px] font-semibold leading-tight tracking-[-0.02em] max-sm:text-[22px]">
            Auditoría de accesos
          </h2>
          <p className="mt-1.5 text-[15px] text-pretty text-muted-foreground">
            Cada pedido de acceso queda firmado en el ledger y no se puede modificar.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div role="group" aria-label="Filtrar por resultado" className="inline-flex rounded-md border border-input/60 bg-card p-0.5">
            {opciones.map(([valor, etiqueta, punto]) => (
              <button
                key={valor}
                type="button"
                aria-pressed={filtro === valor}
                onClick={() => setFiltro(valor)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[5px] px-3 text-sm transition-colors',
                  'outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring',
                  filtro === valor ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {punto && <span aria-hidden="true" className={cn('size-2 rounded-full', punto)} />}
                {etiqueta}
                <span className={cn('tabular-nums', filtro === valor ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{cuenta[valor]}</span>
              </button>
            ))}
          </div>
          <Label className={cn(labelCls, 'min-w-56 max-sm:min-w-0 max-sm:flex-1')}>
            <span className="sr-only">Institución solicitante</span>
            <Dropdown
              value={institucion}
              onChange={setInstitucion}
              options={[{ value: '', label: 'Todas las instituciones' }, ...solicitantes]}
              ariaLabel="Institución solicitante"
              className="h-9"
            />
          </Label>
        </div>
      </div>

      <Panel className="py-2">
        {error && <Result kind="error">{error}</Result>}

        {/* Escritorio: la tabla de la maqueta. */}
        <Table className="min-w-[1000px] table-fixed max-sm:hidden">
          <Columnas anchos={ANCHOS} />
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {COLUMNAS.map((h) => <TableHead key={h} className={cn(thCls, 'h-11 px-3')}>{h}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibles?.map((l) => (
              <TableRow key={l.TxID}>
                <TableCell className={cn(td, 'whitespace-nowrap')}><time dateTime={l.Timestamp} title={l.Timestamp}>{fmtFecha(l.Timestamp)}</time></TableCell>
                <TableCell className={td}><OrgName>{orgByMsp(l.RequesterOrg).label}</OrgName></TableCell>
                <TableCell className={td}><Recurso log={l} /></TableCell>
                <TableCell className={td}><Resultado log={l} /></TableCell>
                <TableCell className={td}><code className="text-muted-foreground" title={l.PatientIDHash}>{shortHash(l.PatientIDHash)}</code></TableCell>
                <TableCell className={td}><code className="text-muted-foreground" title={l.TxID}>{shortHash(l.TxID, 8)}</code></TableCell>
              </TableRow>
            ))}
            {vacio && <EmptyRow cols={COLUMNAS.length}>{vacio}</EmptyRow>}
          </TableBody>
        </Table>

        {/* Celular: una tabla de seis columnas no entra; cada evaluación es un
            ítem con el resultado primero. */}
        <ol className="m-0 hidden list-none flex-col p-0 max-sm:flex">
          {visibles?.map((l) => (
            <li key={l.TxID} className="flex flex-col gap-1 border-b py-3 last:border-b-0">
              <Resultado log={l} />
              <div className="text-[13px]">
                <OrgName>{orgByMsp(l.RequesterOrg).label}</OrgName>
                <span className="text-muted-foreground"> · <time dateTime={l.Timestamp}>{fmtFecha(l.Timestamp)}</time></span>
              </div>
              <Recurso log={l} />
            </li>
          ))}
          {vacio && <li className="py-3 text-center italic text-muted-foreground">{vacio}</li>}
        </ol>
      </Panel>
    </section>
  )
}
