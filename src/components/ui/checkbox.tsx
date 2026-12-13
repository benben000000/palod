'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface CheckboxProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

export const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(
  ({ className, checked = false, onCheckedChange, disabled, onClick, ...props }, ref) => {
    const isChecked = Boolean(checked);

    return (
      <button
        ref={ref}
        type="button"
        role="checkbox"
        aria-checked={isChecked}
        data-state={isChecked ? 'checked' : 'unchecked'}
        disabled={disabled}
        onClick={(e) => {
          onClick?.(e);
          if (!disabled) {
            onCheckedChange?.(!isChecked);
          }
        }}
        className={cn(
          'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D3557] disabled:pointer-events-none disabled:opacity-45',
          className,
        )}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex h-5 w-5 items-center justify-center rounded-[4px] border transition-colors',
            isChecked
              ? 'border-[#1D3557] bg-[#1D3557] text-white'
              : 'border-[#C5D2E3] bg-white text-transparent',
          )}
        >
          <Check className="h-3.5 w-3.5 stroke-[2.5]" />
        </span>
      </button>
    );
  },
);
Checkbox.displayName = 'Checkbox';
