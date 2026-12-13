import React from 'react';
import type { Metadata } from 'next';
import { DemoShowcase } from '@/components/demo/demo-showcase';

export const metadata: Metadata = {
  title: 'Palod Interactive Sandbox — Try 4-Desk PH Negosyo OS',
  description:
    'Upload up to 2 real documents or test 1-click PH samples across Resibo, Sweldo Pro, Singil Legal, and Presyo Benta (3 free runs, no sign-up).',
};

export default function DemoTryPage() {
  return <DemoShowcase />;
}
