import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Text inputs focus on every focus, not only on keyboard focus.
 *
 * `focus-visible` is the right default for buttons, but for a text field it
 * means the ring appears and disappears depending on how the field was
 * reached. These use a plain `focus` ring with no offset, so there is never
 * a second outline drawn around the first one.
 */
const FIELD_BASE =
  "w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground " +
  "placeholder:text-muted-foreground outline-none transition-[border-color,box-shadow] " +
  "focus:border-primary focus:ring-2 focus:ring-primary/25 " +
  "disabled:opacity-50";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(FIELD_BASE, "flex h-10 outline-none", className)}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(FIELD_BASE, "flex resize-none", className)}
    {...props}
  />
));
Textarea.displayName = "Textarea";
