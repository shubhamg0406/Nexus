import * as React from "react"
import { cn } from "../../lib/utils"
import { X } from "lucide-react"

interface DialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: React.ReactNode
}

export function Dialog({ open, onOpenChange, children }: DialogProps) {
  if (!open) return null

  return (
    <div 
      className="fixed inset-0 z-50 overflow-y-auto bg-shade p-4 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onOpenChange?.(false)
        }
      }}
    >
      <div className="relative mx-auto my-3 flex max-h-[calc(100vh-1.5rem)] w-[min(94vw,74rem)] flex-col gap-3 overflow-hidden border border-line bg-card p-5 shadow-raised duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 sm:rounded-control">
        {children}
        <button
          onClick={() => onOpenChange?.(false)}
          className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-part opacity-70 ring-offset-page transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-action focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-track data-[state=open]:text-mute"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </button>
      </div>
    </div>
  )
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col space-y-1.5 pr-9", className)} {...props} />
}

export function DialogTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("text-lg font-semibold leading-none tracking-tight", className)} {...props} />
}

export function DialogDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-mute", className)} {...props} />
}
