import {
  DocsPage,
  DocsTitle,
  DocsBody,
  DocsDescription,
} from "fumadocs-ui/layouts/docs/page";
import { CodeBlock, Pre } from "fumadocs-ui/components/codeblock";

const example = `TIMESTAMP=$(date +%s)
KEY=$(printf %s "$GAME_RESULT_SECRET" | openssl dgst -sha256 -r | cut -d" " -f1)
SIGNATURE=$( (printf %s. "$TIMESTAMP"; cat finish.json) \\
  | openssl dgst -sha256 -mac HMAC -macopt hexkey:$KEY -r | cut -d" " -f1)
curl --fail-with-body -X POST "$HIOSIS_API_URL/matches/$MATCH_ID/game-events/finish" \\
  -H "Content-Type: application/json" \\
  -H "X-Game-Timestamp: $TIMESTAMP" \\
  -H "X-Game-Signature: $SIGNATURE" \\
  --data-binary @finish.json`;
const payload = JSON.stringify(
  {
    eventId: "d28ff3d0-8f64-424d-8e9d-4b367f7bec41",
    teams: [
      "ca5bc638-c367-4451-a521-4e820b3e15e4",
      "a09ca99b-6609-44ae-92e0-5b7778d4789d",
    ],
    outcome: "first",
    scores: [1, 0],
    detail: { mode: "best-of-one" },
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
        Publish a knockout result from your authoritative game server.
      </DocsDescription>
      <DocsBody>
        <div className="docs-endpoint">
          <strong>POST</strong>
          <code>/matches/:id/game-events/finish</code>
        </div>
        <h2 id="provision-the-fixture">Provision the fixture</h2>
        <p>
          Ask the Hiosis operator for the API base, match UUID and fixture
          secret. The operator registers the match as a connected source with a
          dedicated publisher account and a secret of at least 32 characters,
          for example through the API’s <code>GAME_RESULT_SOURCES</code>{" "}
          bootstrap map, which is validated and stored when the API starts.
          Hiosis keeps only the SHA-256 of the secret, and replay fixtures
          inherit the source. Store the secret only on your game server.
        </p>
        <h2 id="build-the-finish-event">Build the finish event</h2>
        <p>
          Generate a new UUID for the completed bout. Replace the example team
          IDs with the fixture’s published slots in order. Your game applies its
          own rules: set <code>outcome</code> to <code>first</code> or{" "}
          <code>second</code> for the winning slot, or <code>draw</code> when
          the bout must be replayed. Optional <code>scores</code> holds one
          nonnegative number per slot (up to six decimal places) and optional{" "}
          <code>detail</code> holds any JSON object under 4,000 characters.
          Hiosis records both as reported and does not interpret them.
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
          use the same ID and payload. Sign every attempt:{" "}
          <code>X-Game-Timestamp</code> is the current Unix time in seconds and{" "}
          <code>X-Game-Signature</code> is the hex HMAC-SHA256 of{" "}
          <code>timestamp.body</code> over the exact bytes sent, keyed with the
          SHA-256 of the secret. Signatures older than five minutes are
          rejected.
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
            score range, detail size and outcome.
          </li>
          <li>
            <strong>401 · Invalid signature.</strong> Check the fixture ID, the
            secret, your clock and that you signed the exact body you sent.
          </li>
          <li>
            <strong>409 · Conflict.</strong> Check the published teams, match
            state and existing result. A review of this fixture or a match that
            feeds it also returns a conflict; keep retrying until it resolves.
            Reusing an event ID with different contents also produces a
            conflict.
          </li>
        </ul>
        <p>
          If the connection drops or the server returns a temporary 5xx error,
          retry the original event with backoff and a fresh signature. An
          identical retry returns the original acknowledgement.
        </p>
      </DocsBody>
    </DocsPage>
  );
}
