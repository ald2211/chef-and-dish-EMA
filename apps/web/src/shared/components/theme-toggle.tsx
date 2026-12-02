import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../app/theme-provider.js';
import { Tooltip } from './tooltip.js';
import { Button } from './ui.js';

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  return <Tooltip label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
    <Button className="theme-toggle" variant="ghost" size="icon" aria-label="Dark mode" aria-pressed={isDark} onClick={toggleTheme}>
      <Sun className="theme-sun" size={16} aria-hidden="true" />
      <Moon className="theme-moon" size={16} aria-hidden="true" />
    </Button>
  </Tooltip>;
}
