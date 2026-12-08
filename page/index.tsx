// The export page as a type B plugin bundle (docs/design/plugin-sdk.md in arra): the Studio renders `Page` in its own
// React tree with { host, options, params }. react, react-router-dom and @arra/ui are external; see `just build-page`.
import { ExportPage } from './ExportPage';
import type { ExportHost } from './api';

function Page({ host }: { host: ExportHost; options?: unknown; params?: Record<string, string> }) {
  return <ExportPage host={host} />;
}

export default { name: 'export', Page };
