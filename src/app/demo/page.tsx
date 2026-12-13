import React from 'react';
import type { Metadata } from 'next';
import { DemoHeroMinimal } from '@/components/demo/demo-hero-minimal';

export const metadata: Metadata = {
  title: 'PALOD — Interactive Demo',
  description: 'Launch the PALOD interactive PH MSME demo.',
};

export default function DemoHeroLandingPage() {
  return <DemoHeroMinimal />;
}
