import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { navigate } from '../router.ts'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>

export function Button({ kind = 'plain', className = '', ...rest }: ButtonProps & { kind?: 'primary' | 'plain' | 'danger' }) {
  return <button type="button" className={`button button-${kind} ${className}`} {...rest} />
}

export function IconButton({ icon: Icon, label, className = '', ...rest }: ButtonProps & { icon: LucideIcon; label: string }) {
  return (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...rest}>
      <Icon size={20} aria-hidden />
    </button>
  )
}

/** Lien interne : garde le comportement normal du navigateur pour un clic avec touche ou molette. */
export function Link({ to, className, children, ...rest }: { to: string; className?: string; children: ReactNode; 'aria-current'?: 'page' }) {
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }
  return <a href={to} className={className} onClick={onClick} {...rest}>{children}</a>
}
