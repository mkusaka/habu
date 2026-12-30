import type { ComponentProps } from "react";
import { ChatPageClient } from "@/components/chat/chat-page-client";
import { SearchGate, type SearchPageProps } from "@/components/chat/search-gate";

type Props = SearchPageProps<ComponentProps<typeof ChatPageClient>>;

export default function SearchSessionPage(props: Props) {
  return props.gate ? <SearchGate gate={props.gate} /> : <ChatPageClient {...props} />;
}
