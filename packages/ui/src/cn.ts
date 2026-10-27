import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

/**
 * Joins class names and resolves Tailwind conflicts, so a consumer's
 * `className` can override a component's defaults (`h-9` beats `h-7`).
 */
export const cn = (...inputs: ReadonlyArray<ClassValue>): string =>
  twMerge(clsx(inputs))
