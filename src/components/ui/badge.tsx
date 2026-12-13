import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Bookkeeper Marks & Audit Stamps — zero pastel green pills, zero square pips.
 */
const badgeVariants = cva(
  'inline-flex items-center px-1.5 py-0.5 text-[11px] font-semibold tracking-tight tabular-nums',
  {
    variants: {
      variant: {
        default: 'rounded-[2px] border border-[#B7C6DA] bg-[#F4F6F9] text-[#1D3557]',
        secondary: 'rounded-[2px] bg-[#EBF0F7] text-[#52627A] font-medium',
        warning: 'rounded-none border-b-2 border-[#E5A00D] bg-[#FFF3B0] text-[#5C3D00]',
        destructive: 'rounded-[2px] border border-[#A61E2A]/60 bg-[#FFF5F5] font-bold text-[#A61E2A]',
        outline: 'rounded-[2px] border border-[#D5DFEC] bg-white text-[#1D3557]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant = 'default', children, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant: variant ?? 'default' }), className)} {...props}>
      <span>{children}</span>
    </div>
  );
}
