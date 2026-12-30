import type { ComponentProps } from "react";
import { SearchHistoriesClient } from "@/components/chat/search-histories-client";
import { SearchGate, type SearchPageProps } from "@/components/chat/search-gate";

type Props = SearchPageProps<ComponentProps<typeof SearchHistoriesClient>>;

export default function SearchHistoriesPage(props: Props) {
  return props.gate ? <SearchGate gate={props.gate} /> : <SearchHistoriesClient {...props} />;
}
