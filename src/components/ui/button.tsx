import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[5px] text-sm font-semibold transition-all duration-150 active:translate-y-[0.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D3557] disabled:pointer-events-none disabled:opacity-45 min-h-[44px] px-4 py-2',
  {
    variants: {
      variant: {
        default: 'bg-[#1D3557] text-white hover:bg-[#152843]',
        stamp: 'bg-[#E5A00D] text-[#111E32] font-bold hover:bg-[#CF8F08]',
        destructive: 'bg-[#A61E2A] text-white hover:bg-[#8A1721]',
        outline: 'border border-[#C5D2E3] bg-white text-[#0F1D30] hover:bg-[#F4F6F9]',
        secondary: 'bg-[#EBF0F7] text-[#1D3557] hover:bg-[#DCE5F2]',
        ghost: 'text-[#52627A] hover:bg-[#EBF0F7] hover:text-[#0F1D30]',
        link: 'text-[#1D3557] underline underline-offset-4 hover:text-[#152843] min-h-0 px-1 py-0',
      },
      size: {
        default: 'min-h-[44px] px-4 py-2',
        sm: 'min-h-[44px] px-3 text-xs',
        lg: 'min-h-[48px] px-6 text-base',
        icon: 'h-[44px] w-[44px] p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        type={asChild ? undefined : type}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
