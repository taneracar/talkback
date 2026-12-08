import { queryOptions } from "@tanstack/react-query";
import { Message_Role, type Message } from "../gen/talkback/v1/assistant_pb";
import type { UiMessage } from "../chat/chatMachine";
import { assistantClient } from "./client";

export const conversationsQuery = queryOptions({
  queryKey: ["conversations"],
  queryFn: async () => (await assistantClient.listConversations({})).conversations,
});

export const conversationQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ["conversation", conversationId],
    queryFn: () => assistantClient.getConversation({ conversationId }),
    // The live chat machine owns messages after the first load.
    staleTime: Infinity,
  });

export function toUiMessage(m: Message): UiMessage {
  return { id: m.id, role: m.role === Message_Role.USER ? "user" : "assistant", parts: [{ kind: "text", text: m.text }] };
}
