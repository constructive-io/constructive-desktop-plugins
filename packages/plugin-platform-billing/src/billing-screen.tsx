import { PluginToolbar, usePluginHost } from '@constructive-desktop/plugin-sdk';
import { Button } from '@constructive-io/ui/button';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import { useMemo, useState } from 'react';

import { createBillingApi } from './billing-api';
import { createPlatformApi } from './platform-api';
import { Customers } from './views/customers';
import { Overview } from './views/overview';
import { Revenue } from './views/revenue';
import { Usage } from './views/usage';

type Tab = 'overview' | 'revenue' | 'customers' | 'usage';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'revenue', label: 'Revenue' },
  { id: 'customers', label: 'Customers' },
  { id: 'usage', label: 'Usage' },
];
const WINDOWS = [7, 30, 90];

export default function PlatformBillingScreen() {
  const host = usePluginHost();
  const api = useMemo(() => createBillingApi(host), [host]);
  const platformApi = useMemo(() => createPlatformApi(host), [host]);
  const [tab, setTab] = useState<Tab>('overview');
  const [days, setDays] = useState(30);
  const [version, setVersion] = useState(0);
  const retry = () => setVersion((value) => value + 1);

  return (
    <div className='flex h-full min-h-0 flex-col bg-muted/20'>
      <PluginToolbar>
        {TABS.map(({ id, label }) => (
          <Button key={id} size='sm' variant={tab === id ? 'default' : 'ghost'} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </Button>
        ))}
        <div className='flex-1' />
        {(tab === 'overview' || tab === 'usage') && (
          <select
            aria-label='Usage window'
            className={nativeSelectClass}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {WINDOWS.map((value) => (
              <option key={value} value={value}>
                Last {value} days
              </option>
            ))}
          </select>
        )}
        <Button size='sm' variant='outline' onClick={retry}>
          Refresh
        </Button>
      </PluginToolbar>
      {tab === 'overview' && <Overview api={api} platformApi={platformApi} version={version} retry={retry} days={days} />}
      {tab === 'revenue' && <Revenue api={api} version={version} retry={retry} />}
      {tab === 'customers' && <Customers api={api} version={version} retry={retry} />}
      {tab === 'usage' && <Usage api={api} platformApi={platformApi} version={version} retry={retry} days={days} />}
    </div>
  );
}
