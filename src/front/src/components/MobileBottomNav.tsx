import React from 'react';
import { BookOpen, Calendar, Map as MapIcon, Settings } from 'lucide-react';
import type { SectionMode } from '../types';

interface MobileBottomNavProps {
  section: SectionMode;
  drawerOpen: boolean;
  onSelectSection: (section: SectionMode) => void;
  onToggleTreeDrawer: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  section,
  drawerOpen,
  onSelectSection,
  onToggleTreeDrawer,
}) => {
  return (
    <nav className="mobile-bottom-nav" aria-label="Primary navigation">
      <button
        type="button"
        className={`mobile-nav-item ${section === 'wiki' ? 'active' : ''}`}
        aria-current={section === 'wiki' ? 'page' : undefined}
        onClick={() => {
          if (section === 'wiki') {
            onToggleTreeDrawer();
          } else {
            onSelectSection('wiki');
          }
        }}
      >
        <BookOpen size={19} />
        <span>{section === 'wiki' && drawerOpen ? 'Close' : 'Wiki'}</span>
      </button>

      <button
        type="button"
        className={`mobile-nav-item ${section === 'journals' ? 'active' : ''}`}
        aria-current={section === 'journals' ? 'page' : undefined}
        onClick={() => onSelectSection('journals')}
      >
        <Calendar size={19} />
        <span>Journal</span>
      </button>

      <button
        type="button"
        className={`mobile-nav-item ${section === 'maps' ? 'active' : ''}`}
        aria-current={section === 'maps' ? 'page' : undefined}
        onClick={() => onSelectSection('maps')}
      >
        <MapIcon size={19} />
        <span>Maps</span>
      </button>

      <button
        type="button"
        className={`mobile-nav-item ${section === 'settings' ? 'active' : ''}`}
        aria-current={section === 'settings' ? 'page' : undefined}
        onClick={() => onSelectSection('settings')}
      >
        <Settings size={19} />
        <span>Settings</span>
      </button>
    </nav>
  );
};
