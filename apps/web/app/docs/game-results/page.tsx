import {
  DocsPage,
  DocsTitle,
  DocsBody,
  DocsDescription,
} from "fumadocs-ui/layouts/docs/page";
import { CodeBlock, Pre } from "fumadocs-ui/components/codeblock";

const example = `curl --fail-with-body -X POST "$HIOSIS_API_URL/matches/$MATCH_ID/game-events/finish" \\
  -H "Content-Type: application/json" \\
  -H "X-Game-Key: $GAME_RESULT_SECRET" \\
  --data-binary @finish.json`;
const payload = JSON.stringify(
  {
    eventId: "d28ff3d0-8f64-424d-8e9d-4b367f7bec41",
    teams: [
      "ca5bc638-c367-4451-a521-4e820b3e15e4",
      "a09ca99b-6609-44ae-92e0-5b7778d4789d",
    ],
    stocks: [1, 0],
    outcome: "first",
  },
  null,
  2,
);
const sections = [
  { title: "Provision the fixture", url: "#provision-the-fixture", depth: 2 },
  { title: "Build the finish event", url: "#build-the-finish-event", depth: 2 },
  { title: "Submit from the server", url: "#submit-from-the-server", depth: 2 },
  { title: "Handle the response", url: "#handle-the-response", depth: 2 },
];

export const metadata = { title: "Send game results" };
export default function GameResults() {
  return (
    <DocsPage toc={sections}>
      <DocsTitle>Send game results</DocsTitle>
      <DocsDescription>
        Publish a final ring-out from your authoritative game server.
      </DocsDescription>
      <DocsBody>
        <div className="docs-endpoint">
          <strong>POST</strong>
          <code>/matches/:id/game-events/finish</code>
        </div>
        <h2 id="provision-the-fixture">Provision the fixture</h2>
        <p>
          Ask the Hiosis operator for the API base, match UUID and fixture
          secret. The operator assigns a dedicated publisher identity and a
          secret of at least 32 characters under that match ID in the API’s{" "}
          <code>GAME_RESULT_SOURCES</code> configuration, then restarts the API.
          Store the secret only on your game server.
        </p>
        <h2 id="build-the-finish-event">Build the finish event</h2>
        <p>
          Generate a new UUID for the completed bout. Replace the example team
          IDs with the fixture’s published slots in order. Each stock count must
          be an integer from 0 to 2, with at least one zero. Use{" "}
          <code>first</code> or <code>second</code> for the surviving slot. Use{" "}
          <code>draw</code> for two zeroes.
        </p>
        <CodeBlock title="finish.json">
          <Pre>
            <code>{payload}</code>
          </Pre>
        </CodeBlock>
        <h2 id="submit-from-the-server">Submit from the server</h2>
        <p>
          Set <code>HIOSIS_API_URL</code> to the API base including{" "}
          <code>/api/v1</code>. Persist the event before sending so that retries
          use the same ID and payload.
        </p>
        <CodeBlock title="Shell">
          <Pre>
            <code>{example}</code>
          </Pre>
        </CodeBlock>
        <h2 id="handle-the-response">Handle the response</h2>
        <ul>
          <li>
            <strong>200 · published.</strong> The response includes{" "}
            <code>resultId</code>. Show the winner. Market payouts follow the
            configured appeal and on-chain challenge windows.
          </li>
          <li>
            <strong>200 · replay_required.</strong> The response has{" "}
            <code>resultId: null</code>. Keep the same fixture, market and
            positions. Start a replay and generate a fresh event ID when it
            finishes.
          </li>
          <li>
            <strong>400 · Invalid payload.</strong> Check UUIDs, slot counts,
            stock range and outcome.
          </li>
          <li>
            <strong>401 · Invalid credential.</strong> Check the fixture ID and
            its server-side key.
          </li>
          <li>
            <strong>409 · Conflict.</strong> Check the published teams, match
            state, existing result and disputes. Reusing an event ID with
            different contents also produces a conflict.
          </li>
        </ul>
        <p>
          If the connection drops or the server returns a temporary 5xx error,
          retry the original event with backoff. An identical retry returns the
          original acknowledgement.
        </p>
      </DocsBody>
    </DocsPage>
  );
}
