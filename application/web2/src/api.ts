// Acceso al BFF (/api, proxy de Vite) y hooks de fetch y SSE.
// Las clínicas cambian en caliente: viven en un cache de módulo que App refresca
// (setClinics) y que las funciones sincrónicas como orgByMsp consultan.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Clinic, ClinicView, SseMessage } from './types'

// Color de cada institución en el grafo, estable por key. Solo azules y
// pizarras (verde y ámbar significan permitido/denegado); todos pasan 3:1.
const COLOR_FIJOS: Record<string, string> = {
  generica1: '#1f3a5f',
  generica2: '#3a6ea5',
}
const PALETA = ['#2d5b8a', '#5b6770', '#4a7fb0', '#36485c', '#6f8193', '#24496f']

export function colorFor(key: string): string {
  if (COLOR_FIJOS[key]) return COLOR_FIJOS[key]
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return PALETA[h % PALETA.length]
}

let clinicsCache: ClinicView[] = []

export function setClinics(lista: Clinic[] | null | undefined): ClinicView[] {
  clinicsCache = (lista ?? []).map((c) => ({
    ...c,
    color: colorFor(c.key),
    activa: c.estado === 'activa',
    label: c.nombre,
  }))
  return clinicsCache
}

export const clinicByKey = (key: string | undefined) => clinicsCache.find((c) => c.key === key)

export const orgByMsp = (mspId: string): { label: string; color: string } =>
  clinicsCache.find((c) => c.mspId === mspId) ?? { label: mspId, color: 'var(--color-neutro)' }

export const msgError = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.error || res.statusText)
  }
  return data as T
}

// reload() se llama tras un alta o una baja y ante los eventos de registro.
export function useClinics() {
  const [clinics, setState] = useState<ClinicView[]>(clinicsCache)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      setState(setClinics(await api<Clinic[]>('/clinics')))
      setError(null)
    } catch (e) {
      setError(msgError(e))
    }
  }, [])

  useEffect(() => { reload() }, [reload])

  return { clinics, error, reload }
}

// Vuelve a pedir cuando cambia `tick` y, si se indica, cada intervalMs.
export function useFetch<T>(path: string, { tick = 0, intervalMs }: { tick?: number; intervalMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      api<T>(path)
        .then((d) => { if (alive) { setData(d); setError(null) } })
        .catch((e) => { if (alive) setError(msgError(e)) })
    load()
    const timer = intervalMs ? setInterval(load, intervalMs) : null
    return () => { alive = false; if (timer) clearInterval(timer) }
  }, [path, intervalMs, tick])

  return { data, error }
}

export function useSSE(onMessage: (msg: SseMessage) => void) {
  const handler = useRef(onMessage)
  useEffect(() => { handler.current = onMessage })

  useEffect(() => {
    const es = new EventSource('/api/events')
    es.onmessage = (e) => handler.current(JSON.parse(e.data))
    return () => es.close()
  }, [])
}

// ---- Navegación (ruteo por hash, sin router) ----
// rutaAnterior: la ficha se abre desde varias vistas y "volver" tiene que
// llevar a la de origen.
let rutaPrevia: string | null = null
export const rutaAnterior = () => rutaPrevia

export function useRuta(): string {
  const [ruta, setRuta] = useState(() => window.location.hash.slice(1) || '/')

  useEffect(() => {
    const alCambiar = (e: HashChangeEvent) => {
      try {
        rutaPrevia = new URL(e.oldURL).hash.slice(1) || '/'
      } catch {
        rutaPrevia = null
      }
      setRuta(window.location.hash.slice(1) || '/')
    }
    window.addEventListener('hashchange', alCambiar)
    return () => window.removeEventListener('hashchange', alCambiar)
  }, [])

  return ruta
}

export const irA = (ruta: string) => { window.location.hash = ruta }
export const rutaActivo = (id: string) => `/activo/${encodeURIComponent(id)}`
export const hrefActivo = (id: string) => `#${rutaActivo(id)}`
export const RUTA_MAPA = '/mapa'

export function idDeRuta(ruta: string): string | null {
  const prefijo = '/activo/'
  if (!ruta.startsWith(prefijo)) return null
  const crudo = ruta.slice(prefijo.length)
  if (!crudo) return null
  try {
    return decodeURIComponent(crudo)
  } catch {
    // Un hash escrito a mano puede traer un % suelto y romper el decode.
    return crudo
  }
}

export const shortHash = (h: string | undefined, n = 10) => (h ? `${h.slice(0, n)}…` : '')
export const fmtTs = (ts: number | undefined) => (ts ? new Date(ts).toLocaleTimeString('es-AR') : '')

// Fechas del ledger (ISO UTC) en hora local. El ISO original va en el title de
// quien lo muestre, para auditar.
const FMT_FECHA = new Intl.DateTimeFormat('es-AR', {
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})
export function fmtFecha(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : FMT_FECHA.format(d).replace(',', '')
}
// Vencimientos (aaaa-mm-dd, 23:59:59 UTC): sin pasar a hora local para no
// correr el día.
export function fmtDia(iso: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}

// El identificador es un slug porque forma parte del nombre del canal.
const JURISDICCIONES: Record<string, string> = {
  caba: 'CABA',
  cordoba: 'Córdoba',
  'entre-rios': 'Entre Ríos',
  neuquen: 'Neuquén',
  'rio-negro': 'Río Negro',
  tucuman: 'Tucumán',
}
const MENORES = new Set(['de', 'del', 'la', 'las', 'los', 'y'])
export function nombreJurisdiccion(slug: string | undefined): string {
  if (!slug) return ''
  if (slug === 'nacional') return 'Nacional'
  if (JURISDICCIONES[slug]) return JURISDICCIONES[slug]
  return slug.split('-')
    .map((w, i) => (i > 0 && MENORES.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}
