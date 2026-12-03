import { RulesManager } from "@/components/alerts/rules-manager";
import { loadAlertCenterData } from "@/lib/alerts/store";
import type { AlertMessage, AlertRule } from "@/lib/alerts/types";
import { createClient } from "@/lib/supabase/server";

export default async function AlertasPage() {
  const supabase = await createClient();
  let rules: AlertRule[] = [];
  let messages: AlertMessage[] = [];
  let loadedAtMs = 0;
  let migrationError: string | null = null;

  try {
    const data = await loadAlertCenterData(supabase);
    rules = data.rules;
    messages = data.messages;
    loadedAtMs = data.loadedAtMs;
  } catch (e) {
    migrationError = e instanceof Error ? e.message : "Error cargando alertas";
  }

  return (
    <RulesManager
      initialRules={rules}
      initialMessages={messages}
      initialNowMs={loadedAtMs}
      migrationError={migrationError}
    />
  );
}
