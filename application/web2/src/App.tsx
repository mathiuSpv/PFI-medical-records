import { useEffect, useState } from 'react'
import { RUTA_MAPA, api, idDeRuta, useClinics, useRuta, useSSE } from './api'
import type { Delivery, FeedItem } from './types'
import { cn } from '@/lib/utils'
import { Panel } from './ui'
import AccessLogPanel from './components/AccessLogPanel'
import ActionsPanel from './components/ActionsPanel'
import AssetPage from './components/AssetPage'
import AssetsPanel from './components/AssetsPanel'
import ClinicsPanel from './components/ClinicsPanel'
import ConsentsPanel from './components/ConsentsPanel'
import EventFeed from './components/EventFeed'
import GraphPanel from './components/GraphPanel'

// Auditoría va primero: es la portada.
const SUBMODULOS = [
  ['auditoria', 'Auditoría'],
  ['instituciones', 'Instituciones'],
  ['acciones', 'Acciones'],
  ['activos', 'Activos'],
  ['consentimientos', 'Consentimientos'],
  ['entregas', 'Entregas'],
] as const

// outline-hidden (y no outline-none) para que focus-visible pueda volver a
// dibujar el contorno.
const solapaCls = (activa: boolean) =>
  cn(
    'relative inline-flex cursor-pointer items-center rounded-md px-3 pb-3 pt-2.5 text-sm font-medium transition-colors duration-150 max-sm:px-2.5',
    'outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-bar-ink',
    'after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-t-full',
    activa
      ? 'text-bar-ink after:bg-bar-ink'
      : 'text-bar-muted hover:bg-accent hover:text-bar-ink',
  )

export default function App() {
  const { clinics, reload: reloadClinics } = useClinics()
  const activas = clinics.filter((c) => c.activa)

  // La consola no actúa como ninguna institución: la org que firma se elige en
  // cada acción (ver ActionsPanel y AssetPage).
  // tick: las tablas se recargan cuando cambia (tras cada acción y evento SSE).
  const [tick, setTick] = useState(0)
  const [feed, setFeed] = useState<FeedItem[]>([])
  const bump = () => setTick((t) => t + 1)

  // '#/activo/<id>' ficha, '#/mapa' grafo a pantalla completa, '#/red'
  // topología, '#/operacion/<mod>' un módulo; '/' cae en Auditoría.
  const ruta = useRuta()
  const activoId = idDeRuta(ruta)
  const soloMapa = ruta === RUTA_MAPA
  const solapa = activoId ? null : ruta === '/red' ? 'red' : 'operacion'
  const subModRuta = ruta.startsWith('/operacion/') ? ruta.slice('/operacion/'.length) : ''
  const subOp = SUBMODULOS.find(([id]) => id === subModRuta)?.[0] ?? 'auditoria'

  // Entregas previas a la carga (el SSE solo trae lo nuevo).
  useEffect(() => {
    api<Delivery[]>('/deliveries')
      .then((ds) => setFeed((f) => {
        const previas = ds
          .filter((d) => !f.some((x) => x.delivery?.id === d.id))
          .map((d): FeedItem => ({ type: 'key-delivery', delivery: d, receivedAt: Date.parse(d.timestamp) }))
          .reverse()
        return [...f, ...previas]
      }))
      .catch(() => {})
  }, [])

  useSSE((msg) => {
    // El progreso de un alta/baja lo muestra el panel de clínicas, no el feed.
    if (msg.type === 'clinic-op') {
      if (msg.estado === 'ok') reloadClinics()
      return
    }
    if (msg.type === 'clinic-event') reloadClinics()
    // Una entrega puede llegar por SSE y por /deliveries a la vez: se agrega una
    // sola vez por id.
    setFeed((f) => {
      const id = msg.type === 'key-delivery' ? msg.delivery?.id : undefined
      if (id && f.some((x) => x.delivery?.id === id)) return f
      return [{ ...msg, receivedAt: Date.now() }, ...f].slice(0, 100)
    })
    bump()
  })

  if (soloMapa) return <GraphPanel clinics={clinics} tick={tick} soloMapa />

  return (
    <div className="p-5 max-sm:px-4 max-sm:py-3">
      <header className="sticky top-0 z-50 -mx-5 -mt-5 mb-5 flex flex-wrap items-center gap-x-9 gap-y-1 border-b bg-bar px-5 pt-2 max-sm:-mx-4 max-sm:-mt-3 max-sm:px-4">
        <a href="#/" className="flex items-center gap-2.5 rounded-md pb-2 outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-bar-ink">
          <img className="block size-10 flex-none" src="/favicon.svg" alt="" width="40" height="40" />
          <h1 className="font-logo text-[23px] font-bold leading-none tracking-[-0.02em] text-bar-ink">medambar</h1>
          <span className="ml-2 border-l pl-3 text-[13px] text-bar-muted max-xl:hidden">Cada acceso, verificable</span>
        </a>

        {/* Son enlaces con URL propia: la vista actual se marca con aria-current. */}
        <nav className="ml-auto flex flex-wrap items-end justify-end gap-1 self-stretch" aria-label="Vistas">
          {SUBMODULOS.map(([id, etiqueta]) => {
            const actual = solapa === 'operacion' && subOp === id
            return (
              <a
                key={id}
                href={`#/operacion/${id}`}
                aria-current={actual ? 'page' : undefined}
                className={solapaCls(actual)}
              >
                {etiqueta}
              </a>
            )
          })}
          {/* Red de datos es otra vista (la topología), no un módulo más. */}
          <span className="mx-2 mb-3 h-5 w-px self-end bg-border" aria-hidden="true" />
          <a href="#/red" aria-current={solapa === 'red' ? 'page' : undefined} className={solapaCls(solapa === 'red')}>
            Red de datos
          </a>
        </nav>
      </header>

      {activoId ? (
        <AssetPage id={activoId} tick={tick} activas={activas} onDone={bump} />
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-4">
            {solapa === 'operacion' ? (
              <>
                {subOp === 'instituciones' && (
                  <ClinicsPanel clinics={clinics} onChanged={() => { reloadClinics(); bump() }} />
                )}
                {subOp === 'acciones' && (
                  activas.length > 0
                    ? <ActionsPanel clinics={activas} onDone={bump} />
                    : <Panel><p className="text-xs text-muted-foreground">No hay instituciones activas. Se dan de alta desde Instituciones.</p></Panel>
                )}
                {subOp === 'activos' && <AssetsPanel tick={tick} />}
                {subOp === 'consentimientos' && <ConsentsPanel tick={tick} />}
                {subOp === 'auditoria' && <AccessLogPanel tick={tick} />}
                {subOp === 'entregas' && <EventFeed feed={feed} soloEntregas />}
              </>
            ) : (
              <GraphPanel clinics={clinics} tick={tick} />
            )}
          </div>
        </>
      )}
    </div>
  )
}
