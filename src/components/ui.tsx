import { X } from 'lucide-react'
import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react'

export function Panel({ title, onClose, children, footer, className = '' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <section className={`panel glass ${className}`} aria-label={title}>
      <header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label={`Close ${title}`}><X size={18} /></button></header>
      <div className="scroll">{children}</div>
      {footer && <footer>{footer}</footer>}
    </section>
  )
}

export function Toggle({ label, on, set, hint }: { label: string; on: boolean; set: (on: boolean) => void; hint?: string }) {
  return (
    <label className="row">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} />
    </label>
  )
}

export function Slider({ label, value, min, max, step = 0.05, set, show }: { label: string; value: number; min: number; max: number; step?: number; set: (v: number) => void; show?: (v: number) => string }) {
  const id = useId()
  return (
    <div className="slider">
      <label htmlFor={id}>{label}</label><output htmlFor={id}>{show ? show(value) : value.toFixed(1)}</output>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))}
        style={{ '--at': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
    </div>
  )
}

export function ColorField({ label, value, set }: { label: string; value: string; set: (v: string) => void }) {
  return <label className="color"><input type="color" value={value} onChange={(e) => set(e.target.value)} /><span>{label}</span></label>
}

export function Segments<T extends string>({ label, value, options, set }: { label: string; value: T; options: { id: T; name: string }[]; set: (v: T) => void }) {
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.id} role="radio" aria-checked={o.id === value} onClick={() => set(o.id)}>{o.name}</button>)}
    </div>
  )
}

export const Button = ({ kind = '', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'go' | 'danger' | '' }) =>
  <button {...p} className={`button ${kind} ${className}`} />

export const DemoTag = () => <em className="demo">Demo</em>

/** Height along a route. */
export function Profile({ heights, distance, format }: { heights: number[]; distance: string; format: (m: number) => string }) {
  const low = Math.min(...heights), high = Math.max(...heights), span = Math.max(high - low, 10)
  const pts = heights.map((h, i) => `${(i / (heights.length - 1)) * 300},${64 - ((h - low) / span) * 56}`)
  return (
    <figure className="profile">
      <svg viewBox="0 0 300 66" preserveAspectRatio="none" role="img" aria-label={`Elevation from ${format(low)} to ${format(high)}`}>
        <path d={`M0,66 L${pts.join(' L')} L300,66 Z`} className="area" /><path d={`M${pts.join(' L')}`} className="edge" />
      </svg>
      <figcaption><span>Lowest {format(low)}</span><span>Highest {format(high)}</span><span>{distance}</span></figcaption>
    </figure>
  )
}
