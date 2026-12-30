import type { ComponentProps } from "react";
import { SearchLandingClient } from "@/components/chat/search-landing-client";
import { SearchGate, type SearchPageProps } from "@/components/chat/search-gate";

type Props = SearchPageProps<ComponentProps<typeof SearchLandingClient>>;

export default function SearchPage(props: Props) {
  return props.gate ? <SearchGate gate={props.gate} /> : <SearchLandingClient {...props} />;
}
