import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          'flex min-h-[44px] w-full rounded-[5px] border border-[#C5D2E3] bg-white px-3 py-2 text-sm text-[#0F1D30] placeholder:text-[#7D8CA3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D3557] disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = 'Input';

export const FileInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(
  ({ className, ...props }, ref) => (
    <input type="file" ref={ref} className={cn('sr-only', className)} {...props} />
  ),
);
FileInput.displayName = 'FileInput';
