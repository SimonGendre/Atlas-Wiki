import React from 'react';
import { ArrowLeft, ArrowRight, Compass, Plus, Search } from 'lucide-react';
import type { World } from '../types';

interface TopBarProps {
  worlds: World[];
  activeWorldId: string;
  onGoHome: () => void;
  onSelectWorld: (worldId: string) => void;
  onOpenCreateWorld: () => void;
  onOpenSearch: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  worlds,
  activeWorldId,
  onGoHome,
  onSelectWorld,
  onOpenCreateWorld,
  onOpenSearch,
}) => {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="brand brand-btn" onClick={onGoHome} title="Go to Home">
          <Compass size={19} style={{ color: 'var(--accent)' }} />
          <span>Atlas Wiki</span>
        </button>

        <select
          className="world-select"
          value={activeWorldId}
          onChange={(e) => onSelectWorld(e.target.value)}
          aria-label="Active World"
        >
          {worlds.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>

        <button type="button" className="btn btn-sm" onClick={onOpenCreateWorld} title="Create New World">
          <Plus size={13} /> World
        </button>

        <div className="history-nav" aria-label="History Navigation">
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => window.history.back()}
            title="Back (Alt+Left)"
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => window.history.forward()}
            title="Forward (Alt+Right)"
          >
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className="btn btn-sm"
          onClick={onOpenSearch}
          title="Quick Switcher & Search (Ctrl/Cmd+K)"
        >
          <Search size={13} /> Search <span className="muted" style={{ fontSize: 11 }}>⌘K</span>
        </button>
      </div>
    </header>
  );
};
