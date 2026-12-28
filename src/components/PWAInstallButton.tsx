import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Modal } from './UI';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg btn-glass-primary font-bold transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-3 py-2 text-xs w-full' : 'px-4 py-2 text-xs'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.14] bg-white/[0.08] backdrop-blur-[12px] hover:border-[#22d3ee]/60 text-slate-100 font-semibold transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'px-3 py-2 text-xs w-full' : 'px-4 py-2 text-xs'
          }`}
        >
          <Download className="w-3.5 h-3.5 text-[#22d3ee] shrink-0" />
          Install App
        </button>

        <Modal
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Install DLS ARENA on iOS"
        >
          <div className="space-y-3 text-sm text-slate-300 leading-relaxed">
            <p>1. Tap the <strong className="text-white">Share</strong> button in Safari.</p>
            <p>2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.</p>
            <p>3. Launch DLS ARENA full-screen directly from your home screen.</p>
          </div>
        </Modal>
      </>
    );
  }

  return null;
}
