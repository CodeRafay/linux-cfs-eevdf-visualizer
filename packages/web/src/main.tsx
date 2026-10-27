import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main>
      <h1>CFS-Viz</h1>
      <p>Linux CFS and EEVDF scheduler visualizer (single CPU model). Work in progress.</p>
    </main>
    <Analytics />
  </StrictMode>,
);
