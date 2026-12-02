import { Toaster } from 'sonner';
import { useTheme } from '../../app/theme-provider.js';

export function WorkspaceToaster() {
  const { theme } = useTheme();
  return <Toaster className="workspace-toaster" theme={theme} containerAriaLabel="Notifications" position="top-right"
    closeButton visibleToasts={2} duration={5000} offset={{ top: 76, right: 24 }}
    mobileOffset={{ top: 'calc(68px + env(safe-area-inset-top))', left: 12, right: 12 }} />;
}
