import { createSearchAPI } from "fumadocs-core/search/server";
import { guides } from "@/app/docs/guides";

export const { GET } = createSearchAPI("simple", { indexes: guides });
