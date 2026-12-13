import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Stamped Passbook Margin Entry — zero bullet dots, zero green status text, zero SVG alert icons.
 */
const alertVariants = cva(
  'relative flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-3 w-full rounded-[3px] border border-[#D5DFEC] border-l-[3px] px-3.5 py-2.5 text-sm',
  {
    variants: {
      variant: {
        default: 'border-l-[#1D3557] bg-white text-[#0F1D30]',
        warning: 'border-l-[#E5A00D] bg-[#FFFDF5] text-[#5C3D00]',
        destructive: 'border-l-[#A61E2A] bg-[#FFF8F8] text-[#8C1823]',
        success: 'border-l-[#1D3557] bg-white text-[#0F1D30]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

const stampLabels: Record<NonNullable<VariantProps<typeof alertVariants>['variant']>, string> = {
  default: 'NOTE',
  warning: 'HOLD',
  destructive: 'ALERT',
  success: 'SAVED',
};

const stampStyles: Record<NonNullable<VariantProps<typeof alertVariants>['variant']>, string> = {
  default: 'border-[#B7C6DA] text-[#1D3557]',
  warning: 'border-[#E5A00D] bg-[#FFF3B0] text-[#5C3D00]',
  destructive: 'border-[#A61E2A]/60 text-[#A61E2A]',
  success: 'border-[#1D3557]/50 text-[#1D3557]',
};

export const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>
>(({ className, variant = 'default', children, ...props }, ref) => {
  const key = variant ?? 'default';
  return (
    <div ref={ref} role="alert" className={cn(alertVariants({ variant: key }), className)} {...props}>
      <span
        className={cn(
          'inline-block w-fit shrink-0 rounded-[2px] border px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-wider leading-none',
          stampStyles[key],
        )}
      >
        {stampLabels[key]}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
    </div>
  );
});
Alert.displayName = 'Alert';

export const AlertTitle = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => <h5 ref={ref} className={cn('font-semibold leading-snug', className)} {...props} />,
);
AlertTitle.displayName = 'AlertTitle';

export const AlertDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => <div ref={ref} className={cn('text-sm leading-relaxed', className)} {...props} />,
);
AlertDescription.displayName = 'AlertDescription';
