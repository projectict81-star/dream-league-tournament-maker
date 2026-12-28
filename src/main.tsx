import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('The DLS ARENA app root is missing.');
}

const root = createRoot(rootElement);

function StartupScreen({ error }: { error?: unknown }) {
  const message =
    error instanceof Error ? error.message : 'DLS ARENA could not start. Please try again.';

  return (
    <main
      className="min-h-screen flex items-center justify-center bg-[#050814] p-6 text-white"
      role={error ? undefined : 'status'}
      aria-live={error ? undefined : 'polite'}
    >
      <section className="max-w-md space-y-4 text-center">
        <h1 className="font-display text-3xl font-bold">DLS ARENA</h1>
        <p>{error ? message : 'Loading the arena…'}</p>
        {Boolean(error) && (
          <button
            type="button"
            className="rounded-lg bg-blue-500 px-5 py-3 font-semibold text-white"
            onClick={() => window.location.reload()}
          >
            Reload app
          </button>
        )}
      </section>
    </main>
  );
}

root.render(<StartupScreen />);

void import('./App.tsx')
  .then(({ default: App }) => {
    root.render(<App />);
  })
  .catch((error: unknown) => {
    console.error('DLS ARENA failed to initialize:', error);
    root.render(<StartupScreen error={error} />);
  });

try {
  registerSW({ immediate: true });
} catch (error) {
  console.error('DLS ARENA service worker registration failed:', error);
}
