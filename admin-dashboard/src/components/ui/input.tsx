import * as React from 'react'
import { cn } from '@/lib/utils'
import { sanitizeInputValue, validationProfile } from '@/lib/input-validation'

type InputProps = React.ComponentProps<'input'> & { 'data-validation'?: 'none' | 'code' | 'steamId' | 'rconCommand' };

function Input({ className, type, onChange, 'data-validation': validation, ...props }: InputProps) {
  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    if (validation !== 'none') {
      const profile = validationProfile({ dataset: event.currentTarget.dataset, id: props.id, ariaLabel: typeof props['aria-label'] === 'string' ? props['aria-label'] : undefined, placeholder: props.placeholder, type });
      if (profile) event.currentTarget.value = sanitizeInputValue(event.currentTarget.value, profile);
    }
    onChange?.(event);
  };
  return (
    <input
      type={type}
      data-slot='input'
      data-validation={validation}
      className={cn(
        'flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
        className
      )}
      {...props}
      onChange={handleChange}
    />
  )
}

export { Input }
