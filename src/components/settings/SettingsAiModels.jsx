import { Sparkles } from 'lucide-react';
import AiModelSettingsCard from '@/components/settings/AiModelSettingsCard';
import MarketAssistantSettings from '@/components/markets/MarketAssistantSettings';
import EmailRouterAdvisorAiSettings from '@/components/email-router/EmailRouterAdvisorAiSettings';

export default function SettingsAiModels({ dashboard }) {
  return (
    <div className="space-y-5">
      {dashboard && (
        <AiModelSettingsCard
          title="Dashboard AI Search"
          description="Choose automatic routing or a manual model. Salesforce records are never sent to the model."
          icon={Sparkles}
          modelLabel="Dashboard AI selection"
          canManage
          privacyNote="Only the user’s search sentence is sent. FCOS validates the structured result and builds Salesforce filters server-side."
          {...dashboard}
        />
      )}
      <MarketAssistantSettings />
      {dashboard && <EmailRouterAdvisorAiSettings />}
      {dashboard?.otherAutomaticRoutes?.length > 0 && (
        <section className="rounded-lg border border-border bg-card p-4">
          <h3 className="text-sm font-semibold">Other automatic model choices</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            These defaults apply when a task has no override. Changing the selections above does not change these tasks.
          </p>
          <dl className="mt-3 divide-y divide-border text-sm">
            {dashboard.otherAutomaticRoutes.map(route => (
              <div key={route.label} className="flex justify-between gap-4 py-2">
                <dt>{route.label}</dt>
                <dd>{route.modelLabel} · {route.reasoningEffort} reasoning</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
