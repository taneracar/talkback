import { createClient, createRouterTransport, type Client, type Transport } from "@connectrpc/connect";
import { AssistantService } from "../gen/talkback/v1/assistant_pb";
import { createFakeAssistant } from "../server/fakeAssistant";
import { $faults } from "../stores/faults";

export type AssistantClient = Client<typeof AssistantService>;

/**
 * The demo runs against an in-browser fake of the service. Swapping this for
 * createConnectTransport({ baseUrl }) from @connectrpc/connect-web is the only
 * change needed to talk to a real backend.
 */
export function createDemoTransport(): Transport {
  const fake = createFakeAssistant(() => $faults.get());
  return createRouterTransport(fake.routes);
}

export const assistantClient: AssistantClient = createClient(AssistantService, createDemoTransport());
