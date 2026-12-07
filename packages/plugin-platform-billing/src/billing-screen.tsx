import { PluginToolbar, usePluginHost } from '@constructive-desktop/plugin-sdk';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@constructive-io/ui/select';
import { Segmented, TooltipIconButton } from '@constructive-io/ui/workspace-kit';
import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';

import { createBillingApi } from './billing-api';
import { createPlatformApi } from './platform-api';
import { Customers } from './views/customers';
import { Overview } from './views/overview';
import { Revenue } from './views/revenue';
import { Usage } from './views/usage';

export type Tab = 'overview' | 'revenue' | 'customers' | 'usage';

const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'revenue', label: 'Revenue' },
  { value: 'customers', label: 'Customers' },
  { value: 'usage', label: 'Usage' },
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
    <div className='flex h-full min-h-0 flex-col'>
      <PluginToolbar>
        <Segmented label='Billing view' value={tab} options={TABS} onChange={setTab} className='min-w-0 max-w-sm flex-1 basis-64' />
        <div className='ms-auto flex shrink-0 items-center gap-1.5'>
          {tab === 'overview' || tab === 'usage' ? (
            <Select value={String(days)} onValueChange={(value) => setDays(Number(value))}>
              <SelectTrigger size='sm' aria-label='Usage window' className='w-36 min-w-0'>
                <SelectValue>Last {days} days</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {WINDOWS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    Last {value} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <TooltipIconButton label='Refresh' side='bottom' onClick={retry}>
            <RefreshCw aria-hidden='true' className='size-3.5' />
          </TooltipIconButton>
        </div>
      </PluginToolbar>
      {tab === 'overview' && <Overview api={api} platformApi={platformApi} version={version} retry={retry} days={days} open={setTab} />}
      {tab === 'revenue' && <Revenue api={api} version={version} retry={retry} />}
      {tab === 'customers' && <Customers api={api} version={version} retry={retry} />}
      {tab === 'usage' && <Usage api={api} platformApi={platformApi} version={version} retry={retry} days={days} />}
    </div>
  );
}
