import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { Toaster } from './components/Toaster';
import './index.css';
import { AuthProvider } from './lib/auth';
import { createQueryClient } from './lib/queryClient';
import { RealtimeProvider } from './lib/realtime';

const queryClient = createQueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RealtimeProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </RealtimeProvider>
      </AuthProvider>
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
);
