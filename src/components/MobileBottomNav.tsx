import { Clock, HardDrive, Menu, Search, Wrench } from 'lucide-react';
import type { SidebarSection } from '../types/files';

interface MobileBottomNavProps {
  activeSection: SidebarSection;
  onSelectSection: (section: SidebarSection) => void;
  onSearch: () => void;
  onOpenTools: () => void;
  onOpenMore: () => void;
}

/** Thumb-reachable navigation for phones and small tablets (hidden on lg+). */
export function MobileBottomNav({
  activeSection,
  onSelectSection,
  onSearch,
  onOpenTools,
  onOpenMore,
}: MobileBottomNavProps) {
  const items = [
    { key: 'drive', label: 'Arquivos', icon: HardDrive, active: activeSection === 'drive', onClick: () => onSelectSection('drive') },
    { key: 'recent', label: 'Recentes', icon: Clock, active: activeSection === 'recent', onClick: () => onSelectSection('recent') },
    { key: 'search', label: 'Buscar', icon: Search, active: false, onClick: onSearch },
    { key: 'tools', label: 'Ferramentas', icon: Wrench, active: false, onClick: onOpenTools },
    { key: 'more', label: 'Mais', icon: Menu, active: false, onClick: onOpenMore },
  ];
  return (
    <nav
      aria-label="Navegação principal"
      className="lg:hidden shrink-0 grid grid-cols-5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pb-[env(safe-area-inset-bottom)]"
    >
      {items.map(({ key, label, icon: Icon, active, onClick }) => (
        <button
          key={key}
          type="button"
          onClick={onClick}
          aria-current={active ? 'page' : undefined}
          className={`h-14 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
            active
              ? 'text-blue-700 dark:text-blue-300'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Icon className="w-5 h-5" aria-hidden="true" />
          {label}
        </button>
      ))}
    </nav>
  );
}
