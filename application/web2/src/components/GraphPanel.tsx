// Una sola relación (institución emitió documento); accesos y consentimientos
// van como datos de esa arista. El layout se calcula entero, sin animar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Maximize2, Minimize2, RefreshCw } from 'lucide-react'
import { RUTA_MAPA, irA, nombreJurisdiccion, orgByMsp, rutaActivo, useFetch } from '../api'
import { TIPOS, acomodar, construirGrafo } from '../grafo'
import type { GraphNode, PosicionPrevia } from '../grafo'
import type { AccessLog, Asset, ClinicView, Consent } from '../types'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { Hint, Panel, Prop, Props, labelCls } from '../ui'
import Dropdown from './Dropdown'

// El viewBox mide lo mismo que el lienzo (1 unidad = 1 px) para que los rótulos
// no cambien de tamaño. El alto crece con los nodos para que no se pisen.
const W_INICIAL = 1120
const W_MIN = 320
const H_MIN = 440
const H_MAX = 900
const altoPara = (nodos: number, ancho: number) =>
  Math.min(H_MAX, Math.max(H_MIN, 300 + nodos * 13 * Math.max(1, 700 / ancho)))

// Distancia del centro al borde en la dirección dada: el activo es un
// rectángulo y con un radio fijo la flecha quedaría corrida.
function radioBorde(nodo: GraphNode, dx: number, dy: number) {
  const t = TIPOS[nodo.tipo]
  if (nodo.tipo !== 'activo') return t.radio
  const hw = t.radio
  const hh = t.radio * 0.72
  const ax = Math.abs(dx) || 0.001
  const ay = Math.abs(dy) || 0.001
  const d = Math.sqrt(ax * ax + ay * ay)
  return ax * hh > ay * hw ? (hw * d) / ax : (hh * d) / ay
}

type Arrastre =
  | { tipo: 'nodo'; id: string; dx: number; dy: number; x0: number; y0: number; movio: boolean; documento: string | null }
  | { tipo: 'lienzo'; x0: number; y0: number; vx: number; vy: number }

// Perfilados con el color del lienzo para que se lean sobre una arista.
const TEXTO_PERFILADO = 'pointer-events-none stroke-background stroke-[3px] [paint-order:stroke] [stroke-linejoin:round]'

export default function GraphPanel({ clinics, tick, soloMapa = false }: { clinics: ClinicView[]; tick: number; soloMapa?: boolean }) {
  const { data: assets } = useFetch<Asset[]>('/assets', { tick })
  const { data: consents } = useFetch<Consent[]>('/consents', { tick })
  const { data: logs } = useFetch<AccessLog[]>('/access-logs', { tick })

  const [sel, setSel] = useState<GraphNode | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [vista, setVista] = useState({ x: 0, y: 0, k: 1 })
  const [, setFrame] = useState(0)
  // Se ve una sola capa a la vez. Por defecto la nacional, que incluye a todas
  // las instituciones.
  const [capaSel, setCapaSel] = useState('nacional')

  const svgRef = useRef<SVGSVGElement>(null)
  const mundoRef = useRef<SVGGElement>(null)
  const nodosRef = useRef<GraphNode[]>([])
  const lienzoRef = useRef<HTMLDivElement>(null)
  const layoutRef = useRef({ W: 0, H: 0, completo: false })
  const arrastreRef = useRef<Arrastre | null>(null)

  const [tam, setTam] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = lienzoRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([entrada]) => {
      const w = Math.round(entrada.contentRect.width)
      const h = Math.round(entrada.contentRect.height)
      // Se ignoran variaciones de pocos píxeles (scrollbars, redondeos).
      setTam((t) => (Math.abs(t.w - w) < 4 && Math.abs(t.h - h) < 4 ? t : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const grafoFull = useMemo(
    () => construirGrafo({
      clinics,
      assets,
      consents,
      logs,
      etiquetaOrg: (msp) => orgByMsp(msp).label,
    }),
    [clinics, assets, consents, logs],
  )

  // Si la capa elegida ya no tiene nodos, cae a la primera disponible.
  const capaActiva = grafoFull.capas.includes(capaSel) ? capaSel : (grafoFull.capas[0] ?? 'nacional')

  const grafo = useMemo(() => {
    const nodos = grafoFull.nodos
      .filter((n) => n.capas.includes(capaActiva))
      .map((n) => ({ ...n, capa: capaActiva }))
    const ids = new Set(nodos.map((n) => n.id))
    const aristas = grafoFull.aristas.filter((a) => ids.has(a.origen) && ids.has(a.destino))
    return { nodos, aristas, capas: [capaActiva] }
  }, [grafoFull, capaActiva])

  const cargando = !assets || !consents || !logs

  const W = Math.max(W_MIN, tam.w || W_INICIAL)
  const H = soloMapa && tam.h > 0
    ? Math.max(tam.h, 320)
    : Math.max(altoPara(grafo.nodos.length, W), (grafo.capas.length || 1) * 170)

  // Se conservan las posiciones previas (escaladas) para no reordenar todo al
  // emitir o rotar. Un layout hecho durante la carga no cuenta como previo.
  useEffect(() => {
    const prev = layoutRef.current
    const sx = prev.W ? W / prev.W : 1
    const sy = prev.H ? H / prev.H : 1
    const previas = prev.completo
      ? new Map<string, PosicionPrevia>(nodosRef.current.map((n) => [n.id, { x: n.x * sx, y: n.y * sy, fijo: n.fijo }]))
      : null
    const nodos = grafo.nodos.map((n) => ({ ...n }))
    acomodar(nodos, grafo.aristas, W, H, grafo.capas, previas)
    nodosRef.current = nodos
    layoutRef.current = { W, H, completo: !cargando }
    setFrame((f) => f + 1)
  }, [grafo, W, H, cargando])

  const reacomodar = useCallback(() => {
    const nodos = grafo.nodos.map((n) => ({ ...n }))
    acomodar(nodos, grafo.aristas, W, H, grafo.capas)
    nodosRef.current = nodos
    layoutRef.current = { W, H, completo: !cargando }
    setVista({ x: 0, y: 0, k: 1 })
    setFrame((f) => f + 1)
  }, [grafo, W, H, cargando])

  // Pantalla -> grafo, con la matriz del grupo que tiene el zoom/pan.
  const aMundo = (evt: { clientX: number; clientY: number }) => {
    const svg = svgRef.current
    const g = mundoRef.current
    if (!svg || !g) return { x: 0, y: 0 }
    const p = svg.createSVGPoint()
    p.x = evt.clientX
    p.y = evt.clientY
    const m = g.getScreenCTM()
    if (!m) return { x: 0, y: 0 }
    const q = p.matrixTransform(m.inverse())
    return { x: q.x, y: q.y }
  }

  useEffect(() => {
    const mover = (evt: PointerEvent) => {
      const arr = arrastreRef.current
      if (!arr) return
      if (arr.tipo === 'nodo') {
        // Por debajo de 4 px es un clic, no un arrastre.
        if (Math.hypot(evt.clientX - arr.x0, evt.clientY - arr.y0) < 4) return
        arr.movio = true
        const p = aMundo(evt)
        const vivo = nodosRef.current.find((n) => n.id === arr.id)
        if (!vivo) return
        vivo.x = p.x + arr.dx
        vivo.y = p.y + arr.dy
        // Se ancla sin recalcular el layout, que movería todo el grafo.
        vivo.fijo = true
        setFrame((f) => f + 1)
      } else {
        setVista((v) => ({ ...v, x: arr.vx + (evt.clientX - arr.x0), y: arr.vy + (evt.clientY - arr.y0) }))
      }
    }
    const soltar = () => {
      const arr = arrastreRef.current
      arrastreRef.current = null
      // Clic sin arrastre sobre un documento: abre su página, igual que la línea.
      if (arr?.tipo === 'nodo' && !arr.movio && arr.documento) {
        irA(rutaActivo(arr.documento))
      }
    }
    window.addEventListener('pointermove', mover)
    window.addEventListener('pointerup', soltar)
    return () => {
      window.removeEventListener('pointermove', mover)
      window.removeEventListener('pointerup', soltar)
    }
  }, [])

  // Listener nativo no pasivo: el onWheel de React es pasivo y no permite
  // preventDefault, y la página se desplazaría junto con el zoom.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return undefined
    const onWheel = (evt: WheelEvent) => {
      evt.preventDefault()
      setVista((v) => {
        const factor = evt.deltaY < 0 ? 1.12 : 1 / 1.12
        return { ...v, k: Math.max(0.35, Math.min(3, v.k * factor)) }
      })
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  const posiciones = new Map(nodosRef.current.map((n) => [n.id, n]))

  return (
    <Panel
      expanded={soloMapa}
      title={
        <div className="flex items-center gap-2.5">
          {soloMapa && <img className="block flex-none" src="/favicon.svg" alt="Medambar" width="28" height="28" />}
          <h2 className="text-base font-semibold leading-tight">Trazabilidad de los activos</h2>
        </div>
      }
      action={
        grafoFull.capas.length > 0 && (
          <Label className={cn(labelCls, 'flex-row items-center gap-2 whitespace-nowrap max-sm:flex-col max-sm:items-stretch max-sm:gap-1')}>
            Capa de red
            <Dropdown
              className="min-w-[220px] max-sm:min-w-0"
              value={capaActiva}
              onChange={setCapaSel}
              options={grafoFull.capas.map((c) => ({ value: c, label: nombreJurisdiccion(c) }))}
              ariaLabel="Capa de red"
            />
          </Label>
        )
      }
    >
      <div
        className={cn(
          soloMapa
            ? 'flex min-h-0 w-full flex-1 flex-col gap-4'
            : 'grid grid-cols-[minmax(0,1fr)_300px] items-start gap-4 max-[1000px]:grid-cols-1',
        )}
      >
        <div ref={lienzoRef} className={cn('relative min-w-0', soloMapa && 'min-h-0 w-full flex-1 overflow-hidden')}>
          {/* Botones de solo icono: llevan title y aria-label para lectores de pantalla. */}
          <div className="absolute right-2.5 top-2.5 z-[2] flex gap-1.5">
            <Button
              variant="outline" size="icon-sm" className="bg-card text-[15px]"
              onClick={reacomodar} title="Reacomodar el grafo" aria-label="Reacomodar el grafo"
            >
              <RefreshCw className="size-[15px]" />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              className={cn('bg-card text-[15px]', soloMapa && 'border-primary')}
              onClick={() => irA(soloMapa ? '/red' : RUTA_MAPA)}
              aria-pressed={soloMapa}
              title={soloMapa ? 'Volver a Red de datos' : 'Ver solo el mapa'}
              aria-label={soloMapa ? 'Volver a Red de datos' : 'Ver solo el mapa'}
            >
              {soloMapa ? <Minimize2 className="size-[15px]" /> : <Maximize2 className="size-[15px]" />}
            </Button>
          </div>

          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="xMidYMid meet"
            // touch-none: el arrastre lo maneja el componente. En pantalla completa
            // va absoluto: con h-auto el aspect ratio estiraría la página.
            className={cn(
              'block w-full cursor-grab touch-none rounded-lg border bg-background active:cursor-grabbing',
              soloMapa ? 'absolute inset-0 h-full' : 'h-auto',
            )}
            onPointerDown={(e) => { arrastreRef.current = { tipo: 'lienzo', x0: e.clientX, y0: e.clientY, vx: vista.x, vy: vista.y } }}
            role="img"
            aria-label={`Grafo de trazabilidad con ${grafo.nodos.length} nodos y ${grafo.aristas.length} emisiones de documentos.`}
          >
            <defs>
              <marker
                id="punta-emitio" viewBox="0 0 10 10" refX="9" refY="5"
                markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" className="fill-line" />
              </marker>
            </defs>

            <g ref={mundoRef} transform={`translate(${vista.x}, ${vista.y}) scale(${vista.k})`}>
              {/* Las bandas no capturan el puntero para no estorbar el arrastre. */}
              {grafo.capas.map((capa, i) => {
                const bandH = H / (grafo.capas.length || 1)
                const top = i * bandH
                const esNacional = capa === 'nacional'
                return (
                  <g key={`banda-${capa}`}>
                    <rect
                      x="0" y={top} width={W} height={bandH}
                      className={cn('pointer-events-none fill-transparent stroke-none')}
                    />
                    <text
                      x="14" y={top + 20}
                      className={cn(
                        'pointer-events-none text-xs font-semibold',
                        esNacional ? 'fill-foreground' : 'fill-verifica-ink',
                      )}
                    >
                      {esNacional ? 'Nacional · canal-nacional' : `${nombreJurisdiccion(capa)} · canal-${capa}`}
                    </text>
                  </g>
                )
              })}

              {grafo.aristas.map((a, i) => {
                const o = posiciones.get(a.origen)
                const d = posiciones.get(a.destino)
                if (!o || !d) return null
                const clave = `${a.origen}->${a.destino}-${i}`
                const dx = d.x - o.x
                const dy = d.y - o.y
                const dist = Math.sqrt(dx * dx + dy * dy) || 1
                const rd = radioBorde(d, dx, dy) + 11
                const ro = radioBorde(o, dx, dy) + 2
                const ix = o.x + (dx / dist) * ro
                const iy = o.y + (dy / dist) * ro
                const fx = d.x - (dx / dist) * rd
                const fy = d.y - (dy / dist) * rd
                return (
                  <g key={clave}>
                    <line
                      x1={ix} y1={iy} x2={fx} y2={fy}
                      className={cn('fill-none stroke-line', hover === clave ? 'stroke-[3.5px]' : 'stroke-[1.5px]')}
                      markerEnd="url(#punta-emitio)"
                    />
                    {/* Franja invisible ancha para poder acertarle a la línea. El
                        stopPropagation evita que arranque el pan del lienzo. */}
                    <line
                      x1={ix} y1={iy} x2={fx} y2={fy}
                      className="cursor-pointer stroke-transparent stroke-[14px]"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => irA(rutaActivo(a.documento))}
                      onPointerEnter={() => setHover(clave)}
                      onPointerLeave={() => setHover((h) => (h === clave ? null : h))}
                    />
                  </g>
                )
              })}

              {grafo.nodos.map((n) => {
                const p = posiciones.get(n.id)
                if (!p) return null
                const t = TIPOS[n.tipo]
                const elegido = sel?.id === n.id
                // Borde claro para separarse de las aristas que llegan por detrás.
                const borde = elegido ? 'stroke-foreground stroke-[3px]' : 'stroke-card stroke-2'
                return (
                  <g
                    key={n.id}
                    transform={`translate(${p.x}, ${p.y})`}
                    className="cursor-pointer"
                    onPointerDown={(e: ReactPointerEvent<SVGGElement>) => {
                      e.stopPropagation()
                      const q = aMundo(e)
                      arrastreRef.current = {
                        tipo: 'nodo', id: n.id, dx: p.x - q.x, dy: p.y - q.y,
                        x0: e.clientX, y0: e.clientY, movio: false,
                        documento: n.tipo === 'activo' ? n.etiqueta : null,
                      }
                      setSel(n)
                    }}
                    onDoubleClick={() => { p.fijo = false; setFrame((f) => f + 1) }}
                  >
                    {/* Se distinguen por forma, no solo por color. Una institución dada
                        de baja sigue en el grafo (hueca) porque sus activos siguen existiendo. */}
                    {n.tipo === 'activo' ? (
                      <rect
                        x={-t.radio} y={-t.radio * 0.72} width={t.radio * 2} height={t.radio * 1.44} rx="4"
                        className={cn('fill-activo', borde)}
                      />
                    ) : n.baja ? (
                      <circle
                        r={t.radio}
                        className={cn('fill-card stroke-neutro [stroke-dasharray:4_3]', elegido ? 'stroke-[3px]' : 'stroke-2')}
                      />
                    ) : (
                      <circle r={t.radio} className={cn('fill-primary', borde)} style={n.color ? { fill: n.color } : undefined} />
                    )}
                    {p.fijo && <circle r={t.radio + 6} className="fill-none stroke-input stroke-1 [stroke-dasharray:2_3]" />}
                    <text y={t.radio + 15} textAnchor="middle" className={cn(TEXTO_PERFILADO, 'fill-foreground text-[11px] font-semibold')}>
                      {n.etiqueta}
                    </text>
                    {n.subtipo && (
                      <text y={t.radio + 27} textAnchor="middle" className={cn(TEXTO_PERFILADO, 'fill-muted-foreground text-[10px]')}>
                        {n.subtipo}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>

            {grafo.nodos.length === 0 && (
              <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-muted-foreground text-sm italic">
                {cargando
                  ? 'Cargando…'
                  : clinics.length
                    ? 'Todavía no hay activos. Se emiten desde Acciones.'
                    : 'No hay instituciones en el registro.'}
              </text>
            )}
          </svg>
        </div>

        <aside className={cn('rounded-lg border bg-muted p-3.5', soloMapa && 'max-h-[32vh] w-full overflow-y-auto')}>
          {!sel && (
            <>
              <h3 className="mb-1 text-sm">Referencias</h3>
              {/* Tiene que coincidir con lo dibujado: forma y color. */}
              <ul className={cn('my-2.5 flex list-none gap-1.5 p-0 text-xs', soloMapa ? 'flex-row flex-wrap gap-x-[18px]' : 'flex-col')}>
                <li className="flex items-center gap-2"><span className="size-3 flex-none rounded-full bg-primary" /> Institución</li>
                <li className="flex items-center gap-2"><span className="size-3 flex-none rounded-full border-2 border-dashed border-neutro" /> Institución dada de baja</li>
                <li className="flex items-center gap-2"><span className="h-[11px] w-4 flex-none rounded-sm bg-activo" /> Activo médico digital</li>
                <li className="flex items-center gap-2"><span className="h-[3px] w-4 flex-none rounded-sm bg-line" /> Emisión</li>
              </ul>
            </>
          )}

          {sel && (
            <>
              <h3 className="mb-1 break-words text-sm">{sel.etiqueta}</h3>
              <Hint>{sel.tipo === 'org' ? 'Institución' : 'Activo médico digital'}</Hint>
              <Props layout={soloMapa ? 'grid' : 'col'}>
                {Object.entries(sel.props).map(([k, v]) => (
                  <Prop key={k} label={k}>{v || '—'}</Prop>
                ))}
              </Props>
              <div className="flex flex-wrap gap-2">
                {sel.tipo === 'activo' && (
                  <Button variant="outline" size="sm" onClick={() => irA(rutaActivo(sel.etiqueta))}>
                    Ver bloques →
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setSel(null)}>Cerrar</Button>
              </div>
            </>
          )}
        </aside>
      </div>
    </Panel>
  )
}
