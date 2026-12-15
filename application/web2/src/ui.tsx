// Componentes propios de la consola sobre shadcn/ui. Los primitivos se importan
// directo de components/ui.
import type { ComponentProps, ReactNode } from 'react'
import { Alert } from '@/components/ui/alert'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

// ---- Paneles ----

// `expanded` lo lleva a pantalla completa (vista del mapa).
interface PanelProps extends Omit<ComponentProps<'div'>, 'title'> {
  title?: ReactNode
  action?: ReactNode
  expanded?: boolean
}

export function Panel({ title, action, expanded = false, className, children, ...rest }: PanelProps) {
  return (
    <Card
      className={cn(
        'gap-4 py-4',
        expanded && 'fixed inset-0 z-60 m-0 overflow-hidden rounded-none',
        className,
      )}
      {...rest}
    >
      {(title || action) && (
        <CardHeader className="flex items-center justify-between gap-2.5 px-4 max-sm:px-3">
          {typeof title === 'string' ? <h2 className="text-base font-semibold leading-tight">{title}</h2> : title}
          {action}
        </CardHeader>
      )}
      <CardContent className={cn('px-4 max-sm:px-3', expanded && 'flex min-h-0 flex-1 flex-col')}>{children}</CardContent>
    </Card>
  )
}

export const Hint = ({ className, ...rest }: ComponentProps<'span'>) => (
  <span className={cn('text-xs text-muted-foreground', className)} {...rest} />
)

// ---- Estados ----

// El color nunca va solo: la palabra dice lo mismo. Ámbar solo para denegado.
export type Tone = 'permit' | 'deny' | 'neutral'

const PUNTO: Record<Tone, string> = {
  permit: 'bg-verifica',
  deny: 'bg-alerta',
  neutral: 'bg-neutro',
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  const texto = typeof children === 'string' ? children.charAt(0).toUpperCase() + children.slice(1) : children
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium">
      <span aria-hidden="true" className={cn('size-2 flex-none rounded-full', PUNTO[tone])} />
      {texto}
    </span>
  )
}

const RESULT = {
  ok: 'border-verifica bg-verifica-tint text-foreground',
  error: 'border-destructive bg-destructive-tint text-destructive',
  pending: 'border-transparent bg-transparent text-muted-foreground',
}

export function Result({ kind, className, ...rest }: ComponentProps<'div'> & { kind: keyof typeof RESULT }) {
  return <Alert className={cn('block px-3 py-2.5 text-[13px]', RESULT[kind], className)} {...rest} />
}

export const ErrorText = ({ children }: { children: ReactNode }) => (
  <div className="text-xs text-destructive">{children}</div>
)

// Sin color propio: el color se reserva para el estado.
export function OrgName({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap font-semibold">{children}</span>
}

// ---- Acciones destructivas ----

// La baja y la revocación son transacciones sin deshacer: se confirman, y el
// botón de confirmar repite la acción en vez de decir "Aceptar".
interface ConfirmarProps {
  children: ReactNode
  titulo: ReactNode
  descripcion: ReactNode
  confirmar: string
  onConfirm: () => void
  disabled?: boolean
  title?: string
  size?: 'default' | 'sm'
}

export function Confirmar({ children, titulo, descripcion, confirmar, onConfirm, disabled, title, size }: ConfirmarProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="destructive" size={size} disabled={disabled} title={title}>{children}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{titulo}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">{descripcion}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructiveSolid' })}
            onClick={onConfirm}
          >
            {confirmar}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// ---- Tablas ----

export const EmptyRow = ({ cols, children }: { cols: number; children: ReactNode }) => (
  <TableRow className="hover:bg-transparent">
    <TableCell colSpan={cols} className="p-3.5 text-center italic text-muted-foreground">{children}</TableCell>
  </TableRow>
)

export const thCls = 'h-9 px-2 text-xs font-medium text-muted-foreground'
export const tdCls = 'px-2 py-[7px] align-top whitespace-normal break-words'

// Con table-layout: fixed, filtrar o refrescar no mueve las columnas.
// null = columna flexible.
export const Columnas = ({ anchos }: { anchos: (string | null)[] }) => (
  <colgroup>{anchos.map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}</colgroup>
)

// ---- Formularios ----

export const labelCls = 'flex flex-col items-stretch gap-1.5 text-[13px] font-medium text-muted-foreground'

const PROPS_LAYOUT = {
  col: 'flex flex-col gap-2',
  grid: 'grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-5 gap-y-2.5',
  wide: 'grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-x-6 gap-y-3',
}

export function Props({ layout = 'col', children }: { layout?: keyof typeof PROPS_LAYOUT; children: ReactNode }) {
  return (
    <dl
      className={cn(
        'mb-3 mt-2 [&_dd]:mt-0.5 [&_dd]:break-words [&_dd]:text-[13px] [&_dt]:text-xs [&_dt]:text-muted-foreground',
        PROPS_LAYOUT[layout],
      )}
    >
      {children}
    </dl>
  )
}

export const Prop = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
)

export const enlaceActivo =
  'underline decoration-[#b8c6d4] underline-offset-4 transition-colors hover:decoration-primary'
