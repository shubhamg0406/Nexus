import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

/** The names that index.css adds, so that a later class still replaces an earlier one. */
const twMerge = extendTailwindMerge({
  extend: { theme: { radius: ["box", "control", "part", "logo"], shadow: ["raised"], "font-weight": ["title"] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
