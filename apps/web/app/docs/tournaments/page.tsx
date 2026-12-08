import Link from "next/link";
import {
  DocsPage,
  DocsTitle,
  DocsBody,
  DocsDescription,
} from "fumadocs-ui/layouts/docs/page";

const sections = [
  { title: "Set up the tournament", url: "#set-up-the-tournament", depth: 2 },
  {
    title: "Find your fixtures and scores",
    url: "#find-your-fixtures-and-scores",
    depth: 2,
  },
  { title: "Organiser access", url: "#organiser-access", depth: 2 },
];

export const metadata = { title: "Host a tournament" };
export default function TournamentGuide() {
  return (
    <DocsPage toc={sections}>
      <DocsTitle>Host a tournament</DocsTitle>
      <DocsDescription>
        Use an authorised organiser account to take a fixture from registration
        to kickoff.
      </DocsDescription>
      <DocsBody>
        <h2 id="set-up-the-tournament">Set up the tournament</h2>
        <ol>
          <li>
            Open <Link href="/competitions">Manage tournaments</Link>. Choose
            your game and eligibility policy, select single elimination, and set
            team capacity, lineup size, registration dates and start time.
          </li>
          <li>
            Publish the rules and open registration. Review team applications,
            close registration and lock participants. Publish the draw and
            schedule the match.
          </li>
          <li>
            If you are running a prediction market, open{" "}
            <strong>Fixture markets</strong> and configure the opening time,
            seed per fixture and tournament budget. The budget must cover at
            least one seed. Save your settings.
          </li>
          <li>
            Open the public tournament. Read the fixture ID from its match link
            and request a game credential from the Hiosis operator before
            kickoff. Assign the required match staff, confirm lineups and
            attendance, and start the fixture in Match operations.
          </li>
          <li>
            The broadcaster shares the game tab from the broadcast studio. For a
            market-enabled game, wait until the match is in progress and trading
            is closed before enabling play.
          </li>
        </ol>
        <h2 id="find-your-fixtures-and-scores">
          Find your fixtures and scores
        </h2>
        <p>
          Paths below are relative to <code>/api/v1</code>.
        </p>
        <ul>
          <li>
            <code>GET /public/tournaments/:id</code> returns the public
            tournament, published schedule and standings.
          </li>
          <li>
            <code>GET /public/matches/:id</code> returns the fixture slots. Use
            the two team IDs in position order. After publication, read{" "}
            <code>result.scores</code> and the result revision.
          </li>
          <li>
            <code>GET /matches/:id/market</code> exposes <code>matchState</code>{" "}
            and <code>state.phase</code> for eligible fixtures. The pilot waits
            for <code>in_progress</code> and <code>closed</code>.
          </li>
        </ul>
        <h2 id="organiser-access">Organiser access</h2>
        <p>
          The Hiosis interface uses <code>POST /competitions/save</code> for
          drafts and <code>POST /competitions/transition</code> for lifecycle
          changes. Both require an authenticated organiser with permission for
          the tournament. Game credentials are scoped to reporting one fixture’s
          result.
        </p>
        <p>
          <Link href="/docs/game-results">Send the final game result →</Link>
        </p>
      </DocsBody>
    </DocsPage>
  );
}
