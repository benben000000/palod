import React from 'react';
import { cn } from '@/lib/utils';

export function PalodMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('h-7 w-7 shrink-0', className)}
    >
      <path
        d="M4 3H23L29 9V29H4V19.5C5.65685 19.5 7 18.1569 7 16.5C7 14.8431 5.65685 13.5 4 13.5V3Z"
        fill="#1D3557"
      />
      <rect x="8" y="6.5" width="10" height="3" rx="0.75" fill="#E5A00D" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M10.5 11.5H19.5C22.2614 11.5 24.5 13.7386 24.5 16.5C24.5 19.2614 22.2614 21.5 19.5 21.5H14.5V26H10.5V11.5ZM14.5 14.75V18.25H19C20.1046 18.25 21 17.4665 21 16.5C21 15.5335 20.1046 14.75 19 14.75H14.5Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function PalodLogo({
  showTagline = false,
  className,
}: {
  showTagline?: boolean;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <PalodMark className="h-7 w-7" />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[20px] font-extrabold tracking-[-0.03em] text-[#0F1D30]">
          Palod
        </span>
        {showTagline && (
          <span className="mt-0.5 text-[11px] font-medium text-[#52627A]">
            Pa-load lang pag may gawa
          </span>
        )}
      </span>
    </span>
  );
}
