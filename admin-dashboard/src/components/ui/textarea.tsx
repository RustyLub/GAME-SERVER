import * as React from 'react'
import { cn } from '@/lib/utils'
import { sanitizeInputValue } from '@/lib/input-validation'

function Textarea({ className, onChange, ...props }: React.ComponentProps<'textarea'>) {
  const handleChange: React.ChangeEventHandler<HTMLTextAreaElement> = (event) => {
    if (props['data-validation'] !== 'none' && !className?.includes('font-mono')) event.currentTarget.value = sanitizeInputValue(event.currentTarget.value, 'multilineText');
    onChange?.(event);
  };
  return (
    <textarea
      data-slot='textarea'
      className={cn(
        'flex field-sizing-content min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:ring-destructive/40',
        className
      )}
      {...props}
      onChange={handleChange}
    />
  )
}

export { Textarea }
