import * as React from "react"
import { cn } from "../../lib/utils"

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link"
  size?: "default" | "sm" | "lg" | "icon"
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", ...props }, ref) => {
    return (
      <button
        className={cn(
          "inline-flex items-center justify-center rounded-control text-sm font-medium ring-offset-page transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
          {
            "bg-action text-on-action hover:bg-action-strong": variant === "default",
            "bg-loss text-page hover:opacity-90": variant === "destructive",
            "border border-line bg-card text-ink hover:bg-page": variant === "outline",
            "bg-track text-ink hover:opacity-80": variant === "secondary",
            "text-ink hover:bg-track": variant === "ghost",
            "text-link underline-offset-4 hover:underline": variant === "link",
            "min-h-11 px-4 py-2": size === "default",
            "min-h-11 rounded-control px-3": size === "sm",
            "h-11 rounded-control px-8": size === "lg",
            "h-11 w-11": size === "icon",
          },
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button }
