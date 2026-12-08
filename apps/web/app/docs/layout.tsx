import type { ReactNode } from "react";
import { RootProvider } from "fumadocs-ui/provider/next";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { Root } from "fumadocs-core/page-tree";
import { guides } from "./guides";
import "fumadocs-ui/style.css";
import "./partner.css";

const pages = guides.map(({ title, url }) => ({
  type: "page" as const,
  name: title,
  url,
}));
const tree: Root = {
  name: "Partner documentation",
  children: [
    {
      type: "separator",
      name: <span className="docs-group">Get started</span>,
    },
    pages[0],
    pages[1],
    {
      type: "separator",
      name: <span className="docs-group">Game server API</span>,
    },
    pages[2],
  ],
};

export default function PartnerDocs({ children }: { children: ReactNode }) {
  return (
    <RootProvider theme={{ enabled: false }}>
      <DocsLayout
        tree={tree}
        nav={{
          title: (
            <span className="docs-wordmark">
              Hiosis <span>Docs</span>
            </span>
          ),
          url: "/docs",
        }}
        links={[{ text: "Open Hiosis", url: "/" }]}
        themeSwitch={{ enabled: false }}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
