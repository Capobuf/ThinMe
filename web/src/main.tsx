import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './api';
import App from './App.tsx';
import './index.css';

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    // A 401 elsewhere means the session ended: re-checking it brings back the login form.
    onError: (error, query) => {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        query.queryKey[0] !== 'me'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['me'] });
      }
    },
  }),
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
