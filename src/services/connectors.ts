// Interfaces for outside services. A new integration implements one of these and is then listed in integrations.ts.
import { getPublishWebhook } from "@/lib/settings";

export type PublishableItem = { id: string; title: string; contentType: string; platform: string; body: string; scheduledFor: Date | null };

export interface PublishingConnector {
  id: string;
  /** Throws if delivery fails. Success only means the receiver accepted the item. */
  send(item: PublishableItem): Promise<void>;
}

export interface AnalyticsConnector {
  id: string;
  /** Returns daily values for a date range, using an official API. */
  fetch(range: { from: string; to: string }): Promise<{ date: string; channel: string; metric: string; value: number }[]>;
}

export interface EmailConnector {
  id: string;
  /** Sends only to permission-based lists. */
  sendCampaign(input: { listId: string; subject: string; html: string }): Promise<void>;
}

export const webhookPublisher: PublishingConnector = {
  id: "webhook",
  async send(item) {
    const url = await getPublishWebhook();
    if (!url) throw new Error("No publishing webhook is set up. Add one in Settings.");
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item), signal: AbortSignal.timeout(20000) });
    } catch {
      throw new Error("Could not reach your publishing webhook.");
    }
    if (!res.ok) throw new Error(`Your publishing webhook returned an error (${res.status}).`);
  },
};
