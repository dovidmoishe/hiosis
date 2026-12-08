import {
  DocsPage,
  DocsTitle,
  DocsBody,
  DocsDescription,
} from "fumadocs-ui/layouts/docs/page";
import { Cards, Card } from "fumadocs-ui/components/card";
import { Icon } from "@/components/icons";
import { guides } from "./guides";

export const metadata = { title: "Partner documentation" };
export default function GettingStarted() {
  return (
    <DocsPage footer={{ enabled: false }}>
      <DocsTitle>Partner documentation</DocsTitle>
      <DocsDescription>
        Run a knockout tournament on Hiosis and publish verified scores from
        your game server.
      </DocsDescription>
      <DocsBody>
        <Cards className="partner-guide-cards">
          {guides.slice(1).map((guide) => (
            <Card
              key={guide.url}
              href={guide.url}
              title={guide.title}
              description={guide.description}
              icon={
                <Icon
                  name={
                    guide.url.endsWith("tournaments") ? "tournament" : "draw"
                  }
                />
              }
            />
          ))}
        </Cards>
        <h2>Supported games</h2>
        <p>
          Any two-team knockout title can connect. Your game server applies its
          own rules and reports the winning slot or a draw, with optional scores
          and detail. A decisive finish advances the winner. A draw replays the
          fixture while trading stays closed and positions carry forward.
        </p>
        <h2>API base URL</h2>
        <p>
          For local QA, use <code>http://127.0.0.1:4301/api/v1</code>. For a
          hosted game, request the HTTPS base URL and fixture credential from
          your Hiosis operator.
        </p>
      </DocsBody>
    </DocsPage>
  );
}
