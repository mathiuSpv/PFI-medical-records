// Página de un activo médico digital: la ficha del documento y, para cada
// acceso que se le pidió, el bloque del ledger donde quedó asentado.
//
// El bloque no viene con los datos del activo: se pide por TxID a
// /api/blocks/by-tx, que consulta el system chaincode qscc. Por eso cada acceso
// resuelve su bloque por separado y muestra su propio estado de carga: si el
// peer no responde para uno, los demás igual se ven.
//
// La emisión del activo no tiene bloque acá, y se dice explícitamente: el
// chaincode no guarda el TxID de la emisión ni expone el historial del activo,
// así que no hay por dónde buscarlo.
import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { api, fmtDia, fmtFecha, irA, msgError, orgByMsp, rutaAnterior, useFetch } from '../api'
import type { AccessLog, Asset, BlockInfo, ClinicView, Consent } from '../types'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { Badge, Confirmar, Hint, Panel, Prop, Props, Result, labelCls } from '../ui'
import Dropdown from './Dropdown'

const Hash = ({ children }: { children: ReactNode }) => <code className="break-all">{children}</code>

function Bloque({ txId, channel }: { txId: string; channel?: string }) {
  const [estado, setEstado] = useState<{ cargando?: true; datos?: BlockInfo; error?: string }>({ cargando: true })

  useEffect(() => {
    let vivo = true
    setEstado({ cargando: true })
    // El acceso puede haber quedado en un canal provincial o en el nacional: el
    // canal viene del access-log y se pasa para que qscc mire el canal correcto.
    const qs = channel ? `?channel=${encodeURIComponent(channel)}` : ''
    api<BlockInfo>(`/blocks/by-tx/${txId}${qs}`)
      .then((datos) => { if (vivo) setEstado({ datos }) })
      .catch((err) => { if (vivo) setEstado({ error: msgError(err) }) })
    return () => { vivo = false }
  }, [txId, channel])

  // Superficie hundida y sin borde: va dentro de un ítem del historial que ya
  // tiene el suyo.
  const ficha = 'mt-2.5 rounded-md px-3 py-2.5'

  if (estado.cargando) return <div className={cn(ficha, 'bg-muted italic text-muted-foreground')}>Buscando el bloque…</div>
  if (estado.error) {
    return (
      <div className={cn(ficha, 'bg-destructive-tint text-destructive')}>
        No se pudo leer el bloque: {estado.error}
      </div>
    )
  }

  const b = estado.datos!
  return (
    <div className={cn(ficha, 'bg-muted')}>
      <div className="mb-1.5 text-[13px] font-semibold">Bloque #{b.numero}</div>
      <Props>
        <Prop label="Canal"><code>{b.canal}</code></Prop>
        <Prop label="Transacciones en el bloque">{b.transacciones}</Prop>
        <Prop label="Hash de datos"><Hash>{b.dataHash || '—'}</Hash></Prop>
        <Prop label="Hash del bloque anterior"><Hash>{b.previousHash || '—'}</Hash></Prop>
      </Props>
    </div>
  )
}

// Un año de vigencia: el chaincode exige vencimiento futuro y no acepta
// consentimientos sin plazo, así que hay que fijar uno. Para operar por clic
// se toma el mismo valor por defecto que el formulario completo.
function vencimientoPorDefecto() {
  const d = new Date()
  d.setFullYear(d.getFullYear() + 1)
  return `${d.toISOString().slice(0, 10)}T23:59:59Z`
}

// A la ficha se llega desde el mapa, la tabla de Activos o la Auditoría:
// "volver" lleva a ese lugar. Sin origen conocido (link directo) va al mapa.
const ORIGENES: Record<string, string> = {
  '/red': 'Volver al mapa',
  '/mapa': 'Volver al mapa',
  '/operacion/activos': 'Volver a Activos',
  '/operacion/auditoria': 'Volver a Auditoría',
  '/': 'Volver a Auditoría',
}

type Resultado =
  | { ok: true; accion: string; etiqueta: string; data: { decision?: string; reason?: string } }
  | { ok: false; accion: string; etiqueta: string; error: string }

interface Props_ {
  id: string
  tick: number
  activas?: ClinicView[]
  onDone?: () => void
}

export default function AssetPage({ id, tick, activas = [], onDone }: Props_) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [destino, setDestino] = useState('')
  // Quién pide el acceso. Es lo único que hay que elegir en esta página: ceder y
  // revocar los firma la institución emisora, porque el chaincode no acepta un
  // GrantConsent que venga de otra — no hay decisión que tomar ahí.
  const [solicitante, setSolicitante] = useState('')

  // Las tres acciones comparten forma: bloquean, ejecutan, refrescan y dejan el
  // resultado a la vista. Sin formularios: el recurso ya es este y el resto se
  // deriva del activo.
  const correr = async (accion: string, etiqueta: string, fn: () => Promise<object>) => {
    setOcupado(accion)
    setResultado(null)
    try {
      const data = await fn()
      setResultado({ ok: true, accion, etiqueta, data })
      onDone?.()
    } catch (err) {
      setResultado({ ok: false, accion, etiqueta, error: msgError(err) })
    } finally {
      setOcupado(null)
    }
  }

  const { data: assets } = useFetch<Asset[]>('/assets', { tick })
  const { data: logs } = useFetch<AccessLog[]>('/access-logs', { tick })
  const { data: consents } = useFetch<Consent[]>('/consents', { tick })

  const activo = assets?.find((a) => a.FhirResourceID === id)
  const accesos = (logs ?? [])
    .filter((l) => l.FhirResourceID === id)
    .sort((a, b) => String(b.Timestamp).localeCompare(String(a.Timestamp)))

  const consentimientos = (consents ?? []).filter((c) => c.PatientIDHash === activo?.PatientIDHash)

  const cargandoHistorial = !logs || !consents
  const entradas = consentimientos.length + accesos.length

  const anterior = rutaAnterior()
  const origen = anterior && ORIGENES[anterior] ? anterior : '/red'
  const volver = (
    <Button variant="outline" size="sm" className="shrink-0" onClick={() => irA(origen)}>
      <ArrowLeft className="size-3.5" /> {ORIGENES[origen]}
    </Button>
  )

  if (assets && !activo) {
    return (
      <Panel title="Activo no encontrado" action={volver}>
        <p className="text-xs text-muted-foreground">
          No hay ningún activo con el identificador <code>{id}</code> en el ledger.
        </p>
      </Panel>
    )
  }

  if (!activo) {
    return (
      <Panel title="Cargando…" action={volver} />
    )
  }

  const emisor = orgByMsp(activo.OwnerOrg)

  // Ceder es potestad de quien emitió el documento: el chaincode rechaza un
  // GrantConsent que no venga de la org dueña del activo. Si esa institución
  // está dada de baja no hay con qué firmar, y se dice en vez de ofrecer un
  // botón que va a fallar.
  const emisorActivo = activas.find((c) => c.mspId === activo.OwnerOrg)

  // Solicitantes y destinatarias posibles: cualquier institución activa que no
  // sea la emisora (la dueña ya tiene el recurso, pedirse acceso a sí misma no
  // es un caso).
  const solicitantes = activas.filter((c) => c.mspId !== activo.OwnerOrg)
  const solicitanteValido = solicitantes.some((c) => c.key === solicitante)
    ? solicitante
    : solicitantes[0]?.key ?? ''
  const quienPide = solicitantes.find((c) => c.key === solicitanteValido)

  const destinatarias = solicitantes
  const destinoValido = destinatarias.some((c) => c.key === destino)
    ? destino
    : destinatarias[0]?.key ?? ''
  const orgDestino = destinatarias.find((c) => c.key === destinoValido)

  const consentDestino = consentimientos.find((c) => c.GrantedToOrg === orgDestino?.mspId)
  const cedido = !!consentDestino && !consentDestino.Revoked
    && new Date(consentDestino.Expiry) > new Date()

  const ceder = () => correr('ceder', 'Consentimiento otorgado', () => api<object>('/consents', {
    org: emisorActivo?.key,
    grantedToOrg: orgDestino?.mspId,
    patientIDHash: activo.PatientIDHash,
    resourceTypes: [activo.ResourceType],
    expiry: vencimientoPorDefecto(),
  }))

  const revocar = () => correr('revocar', 'Consentimiento revocado', () => api<object>('/consents/revoke', {
    org: emisorActivo?.key,
    grantedToOrg: orgDestino?.mspId,
    patientIDHash: activo.PatientIDHash,
    // Lista vacía: revoca todo lo otorgado, no solo este tipo.
    resourceTypes: [],
  }))

  const FALLO: Record<string, string> = {
    pedir: 'No se pudo evaluar el pedido de acceso',
    ceder: 'No se pudo otorgar el consentimiento',
    revocar: 'No se pudo revocar el consentimiento',
  }

  const pedirAcceso = () => correr('pedir', 'Pedido de acceso', () =>
    api<object>('/check-access', { org: solicitanteValido, fhirResourceID: id }))

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title={
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold leading-tight">{activo.FhirResourceID}</h2>
            <Hint>
              {activo.ResourceType} · emitido por{' '}
              <strong className="font-semibold text-foreground">{emisor.label}</strong>
            </Hint>
          </div>
        }
        action={volver}
      >

        {/* Las dos acciones del circuito, por clic. El acceso lo pide la
            institución que se elija; ceder y revocar los firma la emisora, sin
            elección posible: el chaincode rechaza un GrantConsent de otra org. */}
        <div className="mb-3 flex flex-wrap items-end gap-2.5">
          <div className="flex flex-wrap items-end gap-2.5">
          <Label className={cn(labelCls, 'min-w-48')}>
            Pedir acceso como
            <Dropdown
              value={solicitanteValido}
              onChange={setSolicitante}
              disabled={!!ocupado || solicitantes.length < 2}
              options={solicitantes.map((c) => ({ value: c.key, label: c.label }))}
              ariaLabel="Pedir acceso como"
            />
          </Label>
          <Button disabled={!!ocupado || !quienPide} onClick={pedirAcceso}>
            {ocupado === 'pedir' ? 'Evaluando…' : 'Pedir acceso'}
          </Button>
          </div>

          {emisorActivo && orgDestino && (
            <div className="flex flex-wrap items-end gap-2.5 border-l pl-5 max-sm:border-l-0 max-sm:pl-0">
              <Label className={cn(labelCls, 'min-w-48')}>
                Otorgar consentimiento a
                <Dropdown
                  value={destinoValido}
                  onChange={setDestino}
                  disabled={!!ocupado || destinatarias.length < 2}
                  options={destinatarias.map((c) => ({ value: c.key, label: c.label }))}
                  ariaLabel="Otorgar consentimiento a"
                />
              </Label>
              {cedido ? (
                // La revocación va con lista vacía: revoca TODO lo cedido a esa
                // institución sobre el paciente, no solo este tipo. El botón y
                // la confirmación lo dicen con los tipos que se pierden.
                <Confirmar
                  disabled={!!ocupado}
                  titulo={`¿Revocar el consentimiento a ${orgDestino.label}?`}
                  descripcion={
                    <>
                      <p>
                        {orgDestino.label} pierde el acceso a <strong className="text-foreground">todos</strong> los
                        documentos de este paciente que emitió {emisor.label}, no solo a este {activo.ResourceType}. Tipos que pierde:
                      </p>
                      <p className="font-medium text-foreground">{consentDestino?.ResourceTypes?.join(', ') || 'todos los tipos'}</p>
                      <p>La revocación queda registrada en el ledger. Para volver a dar acceso hay que otorgar un consentimiento nuevo.</p>
                    </>
                  }
                  confirmar="Revocar consentimiento"
                  onConfirm={revocar}
                >
                  {ocupado === 'revocar' ? 'Revocando…' : 'Revocar consentimiento'}
                </Confirmar>
              ) : (
                <Button variant="outline" disabled={!!ocupado} onClick={ceder}>
                  {ocupado === 'ceder' ? 'Otorgando…' : 'Otorgar por un año'}
                </Button>
              )}
            </div>
          )}

          {!emisorActivo && (
            <Hint>
              {emisor.label} está dada de baja. Sin su firma no se pueden otorgar ni revocar consentimientos sobre este documento.
            </Hint>
          )}

          {solicitantes.length === 0 && (
            <Hint>No hay otra institución activa que pueda pedir acceso a este documento.</Hint>
          )}
        </div>

        {/* aria-live: el veredicto y el resultado de ceder/revocar se anuncian
            al lector de pantalla, no solo se pintan. */}
        <div aria-live="polite" className="flex flex-col gap-2.5 empty:hidden">
        {resultado && !resultado.ok && (
          <Result kind="error"><strong>{FALLO[resultado.accion] ?? 'No se pudo completar la operación'}.</strong> {resultado.error}</Result>
        )}
        {resultado?.ok && resultado.accion === 'pedir' && (
          <div
            className={cn(
              'flex flex-col gap-1 rounded-lg border px-4 py-3.5',
              resultado.data.decision === 'PERMIT' ? 'border-verifica bg-verifica-tint' : 'border-alerta bg-alerta-tint',
            )}
          >
            <div className="flex items-center gap-2.5 text-xl font-semibold">
              <span
                aria-hidden="true"
                className={cn('size-3 flex-none rounded-full', resultado.data.decision === 'PERMIT' ? 'bg-verifica' : 'bg-alerta')}
              />
              {resultado.data.decision === 'PERMIT' ? 'Acceso permitido' : 'Acceso denegado'}
              <span className="text-[13px] font-normal text-muted-foreground">
                Pidió {quienPide?.label}
              </span>
            </div>
            {resultado.data.reason && <div className="text-sm">{resultado.data.reason}</div>}
          </div>
        )}
        {resultado?.ok && resultado.accion !== 'pedir' && (
          <Result kind="ok"><strong>{resultado.etiqueta}.</strong> Ya figura en el historial.</Result>
        )}
        </div>

        {/* Los hashes son largos y no se abrevian: en una vista de auditoría el
            valor completo es el punto. Se parten donde entren. */}
        <Props layout="wide">
          <Prop label="Tipo FHIR">{activo.ResourceType}</Prop>
          <Prop label="Emitido"><span title={activo.Timestamp}>{fmtFecha(activo.Timestamp)}</span></Prop>
          <Prop label="Paciente"><Hash>{activo.PatientIDHash}</Hash></Prop>
          <Prop label="CID en IPFS"><Hash>{activo.IpfsCid}</Hash></Prop>
          <Prop label="Contenido">Cifrado (AES-256-GCM) en IPFS, fuera del ledger</Prop>
        </Props>
      </Panel>

      {/* Historial único: consentimientos y accesos son la misma historia del
          documento y separarlos obligaba a leer dos listas para reconstruirla.
          Los consentimientos van primero porque no traen fecha de otorgamiento
          —el chaincode guarda el vencimiento, no la creación— y no hay con qué
          intercalarlos entre los accesos. */}
      <Panel
        title="Historial"
        action={
          <Hint>
            {cargandoHistorial
              ? 'Cargando…'
              : `${entradas} ${entradas === 1 ? 'movimiento' : 'movimientos'}`}
          </Hint>
        }
      >
        {!cargandoHistorial && entradas === 0 && (
          <p className="text-xs text-muted-foreground">Todavía no hay movimientos sobre este documento.</p>
        )}

        <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
          {consentimientos.map((c) => {
            const para = orgByMsp(c.GrantedToOrg)
            const vencido = new Date(c.Expiry) <= new Date()
            const estado = c.Revoked ? 'revocado' : vencido ? 'vencido' : 'vigente'
            return (
              <li key={`c:${c.GrantedToOrg}`} className="rounded-lg border px-3.5 py-3">
                <div className="mb-1 flex flex-wrap items-center gap-2.5">
                  <Badge tone={estado === 'vigente' ? 'permit' : 'neutral'}>{estado}</Badge>
                  <strong>Consentimiento</strong>
                  <span className="text-muted-foreground">otorgado a</span>
                  <strong>{para.label}</strong>
                </div>
                <div className="text-muted-foreground">
                  {c.ResourceTypes?.length ? c.ResourceTypes.join(', ') : 'Sin tipos vigentes'}
                  {' · vence '}{fmtDia(c.Expiry)}
                </div>
              </li>
            )
          })}

          {accesos.map((l) => {
            const quien = orgByMsp(l.RequesterOrg)
            return (
              <li key={l.TxID} className="rounded-lg border px-3.5 py-3">
                <div className="mb-1 flex flex-wrap items-center gap-2.5">
                  <Badge tone={l.Decision === 'PERMIT' ? 'permit' : 'deny'}>{l.Decision === 'PERMIT' ? 'permitido' : 'denegado'}</Badge>
                  <strong>{quien.label}</strong>
                  <span className="text-muted-foreground">pidió acceso</span>
                  <span className="text-muted-foreground" title={l.Timestamp}>{fmtFecha(l.Timestamp)}</span>
                </div>
                {l.Reason && <div className="text-muted-foreground">{l.Reason}</div>}
                <div className="text-muted-foreground">Transacción <Hash>{l.TxID}</Hash></div>
                <Bloque txId={l.TxID} channel={l._channel} />
              </li>
            )
          })}
        </ol>
      </Panel>
    </div>
  )
}
