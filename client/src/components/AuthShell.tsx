import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

interface AuthShellProps {
  title: string
  description: string
  footer: ReactNode
  children: ReactNode
}

export function AuthShell({ title, description, footer, children }: AuthShellProps) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 px-4 py-10 text-slate-100 sm:px-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-cyan-950/50 via-slate-950 to-slate-950"
      />
      <section className="relative w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/80 p-7 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-9">
        <Link to="/login" className="inline-flex items-center gap-3" aria-label="SyncBoard home">
          <span className="grid size-10 place-items-center rounded-xl bg-cyan-400 font-bold text-slate-950">
            S
          </span>
          <span className="text-lg font-semibold tracking-tight">SyncBoard</span>
        </Link>

        <div className="mt-8">
          <p className="text-xs font-semibold tracking-[0.22em] text-cyan-300 uppercase">
            Your team, in sync
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-400">{description}</p>
        </div>

        <div className="mt-7">{children}</div>
        <div className="mt-7 border-t border-slate-800 pt-6 text-center text-sm text-slate-400">
          {footer}
        </div>
      </section>
    </main>
  )
}
