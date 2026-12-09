"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { HiosisMark } from "@/components/brand";
import { Crowd } from "./crowd";
import { TradeDesk } from "./trade-desk";
import { WaitlistForm } from "./waitlist-form";
import s from "./waitlist.module.css";

gsap.registerPlugin(ScrollTrigger);

const manifesto = "Tournaments live in group chats. Brackets live in spreadsheets. Every fan has a pick, the bets happen somewhere else, and the players get nothing. Hiosis puts the whole scene on one stage.";
const loud = new Set(["nothing.", "one", "stage."]);

const steps = [
  { title: "Run the tournament", copy: "Draws, seeding and schedules. Every audited result moves the bracket." },
  { title: "Stream every match", copy: "Every match gets a public watch page. One link, and the crowd turns up." },
  { title: "Let fans back their side", copy: "A market on every match, from an embedded wallet. Closes at the bell." },
  { title: "Pay the players", copy: "After the challenge window, the market settles and players take their share." },
];

const games = ["Fighters", "Shooters", "Racing", "Card battlers", "MOBAs", "Sports", "Battle royales", "Mobile", "Web2", "Web3"];

const faq = [
  { q: "Which games work with Hiosis?", a: "Any game. Titles are labels an organiser sets up, so nothing has to be integrated first. Studios that want automatic results connect with one signed API call." },
  { q: "Do I need a crypto wallet?", a: "No. Sign up with your email and Hiosis creates an embedded wallet for you. No seed phrase, no extension." },
  { q: "Is real money involved in early access?", a: "Not yet. Markets and payouts run on Solana Devnet with test USDC during early access." },
  { q: "Who decides the result?", a: "Assigned staff watch and audit every match. Connected games report their own finish, and markets wait out a challenge window before settling." },
];

const wires = [
  "M140 48H160V73H180", "M140 98H160V73", "M140 188H160V213H180", "M140 238H160V213",
  "M300 73H320V143H340", "M300 213H320V143",
];

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const markProgress = useRef(0);

  useEffect(() => {
    const html = document.documentElement;
    const previous = html.style.background;
    html.style.background = "#0b0a0a";
    const media = gsap.matchMedia();
    const context = gsap.context(() => {
      media.add("(prefers-reduced-motion: no-preference)", () => {
        const lenis = new Lenis({ lerp: 0.09, wheelMultiplier: 0.95 });
        lenisRef.current = lenis;
        lenis.on("scroll", ScrollTrigger.update);
        const tick = (time: number) => lenis.raf(time * 1000);
        gsap.ticker.add(tick);
        gsap.ticker.lagSmoothing(0);

        // Nav hides while reading down, returns on the way up.
        const nav = root.current!.querySelector(`.${s.nav}`);
        const skew = gsap.quickTo(`.${s.marqueeTrack}`, "skewX", { duration: 0.5, ease: "power3.out" });
        lenis.on("scroll", ({ velocity, direction, scroll }: Lenis) => {
          nav?.classList.toggle(s.navHidden, direction === 1 && scroll > 200);
          skew(gsap.utils.clamp(-10, 10, velocity * -0.35));
        });

        // Curtain: the mark assembles facet by facet, then lifts.
        const curtain = gsap.timeline({ defaults: { ease: "expo.out" } });
        curtain.from(`.${s.curtain} path`, { opacity: 0, scale: 0.6, y: 14, transformOrigin: "50% 50%", stagger: 0.045, duration: 0.7 })
          .to(`.${s.curtainMark}`, { scale: 0.86, opacity: 0, duration: 0.5, ease: "power3.in" }, "+=0.15")
          .to(`.${s.curtain}`, { yPercent: -100, duration: 0.9, ease: "expo.inOut" }, "-=0.2")
          .set(`.${s.curtain}`, { display: "none" });

        // Hero
        const intro = gsap.timeline({ defaults: { ease: "expo.out" }, delay: 1.25 });
        intro.from(`.${s.line} > span`, { yPercent: 115, rotate: 3, duration: 1.3, stagger: 0.09 }, 0.15)
          .from(`[data-intro]`, { opacity: 0, y: 18, filter: "blur(8px)", duration: 1.1, stagger: 0.08 }, 0.55)
          .from(`.${s.crowd}`, { opacity: 0, duration: 2.4, ease: "power2.out" }, 0);
        // The crowd gathers into the mark, holds, then bursts as the match opens.
        const hero = gsap.timeline({ scrollTrigger: { trigger: `.${s.hero}`, start: "top top", end: "bottom bottom", scrub: true,
          onUpdate: (self) => { markProgress.current = self.progress; } } });
        hero.to(`.${s.heroInner}`, { opacity: 0, y: -60, filter: "blur(10px)", ease: "power2.in", duration: 0.22 }, 0.04)
          .to(`.${s.cue}`, { opacity: 0, duration: 0.05 }, 0)
          .fromTo(`.${s.markCaption}`, { opacity: 0, y: 24, filter: "blur(8px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.1, ease: "power3.out" }, 0.52)
          .to(`.${s.markCaption}`, { opacity: 0, y: -16, filter: "blur(6px)", duration: 0.07 }, 0.74)
          .to({}, { duration: 0.19 }, 0.81);

        // Stage: the match opens up to fill the screen.
        const stage = gsap.timeline({ scrollTrigger: { trigger: `.${s.stage}`, start: "top top", end: "bottom bottom", scrub: 1 } });
        // The match opens like a cinema screen: a line of light, then the picture parts top and bottom.
        stage.fromTo(`.${s.stageSlit}`, { scaleX: 0, opacity: 1 }, { scaleX: 1, ease: "expo.out", duration: 0.12 }, 0)
          .fromTo(`.${s.stageFrame}`, { clipPath: "inset(50% 0% 50% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", ease: "power3.inOut", duration: 0.8 }, 0.06)
          .to(`.${s.stageSlit}`, { opacity: 0, duration: 0.15 }, 0.16)
          .fromTo(`.${s.stageFrame} video`, { scale: 1.12 }, { scale: 1, ease: "power2.out", duration: 1.1 }, 0.06)
          .from(`.${s.stageTitle} > span`, { opacity: 0, yPercent: 60, filter: "blur(12px)", stagger: 0.07, duration: 0.4, ease: "power3.out" }, 0.5)
          .to(`.${s.stageTitle}`, { opacity: 0, scale: 0.94, filter: "blur(6px)", duration: 0.3 }, 1.35)
          .from(`[data-hud]`, { opacity: 0, y: 24, stagger: 0.08, duration: 0.35, ease: "power3.out" }, 1.45)
          .to({}, { duration: 0.3 });

        // Manifesto words light up as they're read.
        gsap.fromTo(`.${s.manifesto} span`, { opacity: 0.12 }, { opacity: 1, stagger: 0.06, ease: "none", scrollTrigger: { trigger: `.${s.manifesto}`, start: "top 78%", end: "bottom 50%", scrub: true } });

        // Story: four product states, scrubbed.
        const panels = gsap.utils.toArray<HTMLElement>(`.${s.panel}`);
        const stepEls = gsap.utils.toArray<HTMLElement>(`.${s.step}`);
        const odds = { a: 50.2 };
        const oddsA = root.current!.querySelector<HTMLElement>("[data-odds-a]");
        const oddsB = root.current!.querySelector<HTMLElement>("[data-odds-b]");
        const barA = root.current!.querySelector<HTMLElement>("[data-bar-a]");
        const renderOdds = () => {
          if (oddsA) oddsA.textContent = odds.a.toFixed(1);
          if (oddsB) oddsB.textContent = (100 - odds.a).toFixed(1);
          if (barA) barA.style.width = `${odds.a}%`;
        };
        gsap.set(panels.slice(1), { autoAlpha: 0, y: 30, scale: 0.97 });
        gsap.set(stepEls.slice(1), { opacity: 0.22 });
        const story = gsap.timeline({ scrollTrigger: { trigger: `.${s.story}`, start: "top top", end: "bottom bottom", scrub: 0.8 } });
        story.to(`.${s.progress} i`, { scaleX: 1, ease: "none", duration: 4 }, 0)
          .fromTo(`.${s.wire}`, { strokeDashoffset: 1 }, { strokeDashoffset: 0, stagger: 0.12, duration: 0.5 }, 0.1)
          .from(`.${s.seed}`, { opacity: 0, x: -10, stagger: 0.06, duration: 0.3 }, 0)
          .from(`.${s.champ}`, { opacity: 0, scale: 0.85, duration: 0.3, ease: "back.out(2)" }, 0.75);
        panels.forEach((panel, index) => {
          if (!index) return;
          const at = index;
          story.to(panels[index - 1], { autoAlpha: 0, y: -30, scale: 0.97, duration: 0.3 }, at)
            .to(panel, { autoAlpha: 1, y: 0, scale: 1, duration: 0.35 }, at + 0.1)
            .to(stepEls[index - 1], { opacity: 0.22, duration: 0.25 }, at)
            .to(stepEls[index], { opacity: 1, duration: 0.25 }, at);
        });
        story.to(odds, { a: 54.8, duration: 0.6, ease: "power2.inOut", onUpdate: renderOdds }, 2.35)
          .from(`.${s.check}`, { opacity: 0, x: -12, stagger: 0.12, duration: 0.25 }, 3.3)
          .from(`.${s.stamp}`, { opacity: 0, scale: 1.4, rotate: -8, duration: 0.25, ease: "back.out(2)" }, 3.75)
          .to({}, { duration: 0.2 });

        // Studios terminal types in.
        gsap.from(`.${s.term} [data-line]`, { opacity: 0, x: -10, stagger: 0.14, duration: 0.5, ease: "power2.out", scrollTrigger: { trigger: `.${s.term}`, start: "top 72%" } });
        gsap.from(`.${s.termStamp}`, { opacity: 0, scale: 1.5, duration: 0.5, ease: "back.out(2.2)", delay: 0.9, scrollTrigger: { trigger: `.${s.term}`, start: "top 72%" } });

        // Generic reveals
        gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) =>
          gsap.from(el, { opacity: 0, y: 24, duration: 1, ease: "power3.out", scrollTrigger: { trigger: el, start: "top 85%" } }));
        gsap.from(`.${s.giant} span`, { yPercent: 100, stagger: 0.05, duration: 1.2, ease: "expo.out", scrollTrigger: { trigger: `.${s.giant}`, start: "top 92%" } });

        // Magnetic buttons
        const cleanups = gsap.utils.toArray<HTMLElement>("[data-magnetic]").map((el) => {
          const x = gsap.quickTo(el, "x", { duration: 0.5, ease: "power3.out" });
          const y = gsap.quickTo(el, "y", { duration: 0.5, ease: "power3.out" });
          const move = (e: PointerEvent) => { const b = el.getBoundingClientRect(); x((e.clientX - b.left - b.width / 2) * 0.25); y((e.clientY - b.top - b.height / 2) * 0.35); };
          const leave = () => { x(0); y(0); };
          el.addEventListener("pointermove", move); el.addEventListener("pointerleave", leave);
          return () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", leave); };
        });

        return () => { cleanups.forEach((c) => c()); gsap.ticker.remove(tick); lenis.destroy(); lenisRef.current = null; };
      });
    }, root);
    return () => { context.revert(); media.revert(); html.style.background = previous; };
  }, []);

  function go(event: React.MouseEvent<HTMLAnchorElement>) {
    const lenis = lenisRef.current;
    const target = event.currentTarget.getAttribute("href");
    if (!lenis || !target) return;
    event.preventDefault();
    lenis.scrollTo(target, { duration: 1.6 });
  }

  return <div ref={root} className={s.root}>
    <div className={s.curtain} aria-hidden="true"><HiosisMark className={s.curtainMark} /></div>
    <div className={s.grain} aria-hidden="true" />
    <header className={s.nav}>
      <a href="#top" className={s.brand} onClick={go}><HiosisMark className={s.mark} /><span>Hiosis</span></a>
      <nav className={s.links} aria-label="Sections">
        <a href="#how" onClick={go}>How it works</a>
        <a href="#trade" onClick={go}>Market</a>
        <a href="#studios" onClick={go}>Studios</a>
        <a href="#faq" onClick={go}>FAQ</a>
      </nav>
      <a href="#join" className={s.navCta} onClick={go}>Request access</a>
    </header>

    <main id="top">
      <section className={s.hero}>
        <div className={s.heroSticky}>
        <Crowd className={s.crowd} intensity={1.15} progress={markProgress} />
        <div className={s.heroInner}>
          <p className={s.kicker} data-intro><span className={s.dot} />Early access · Solana Devnet</p>
          <h1 className={s.title}>
            <span className={s.line}><span>Every game</span></span>
            <span className={s.line}><span>has a <em>crowd.</em></span></span>
          </h1>
          <p className={s.heroSub} data-intro>Hiosis gives any game an esports scene. Run the tournament, stream the match, let fans back their side and pay the players.</p>
          <div className={s.heroForm} data-intro><WaitlistForm /></div>
        </div>
        <p className={s.markCaption} aria-hidden="true">Same games. <span>Bigger possibilities.</span></p>
        <span className={s.cue} aria-hidden="true">Scroll</span>
        </div>
      </section>

      <section className={s.stage} aria-label="Live match">
        <div className={s.stageSticky}>
          <div className={s.stageFrame}>
            <video src="/landing/arena.mp4" poster="/landing/arena.jpg" autoPlay muted loop playsInline aria-label="Ember Rift grand final, Falcon against Zanta" />
            <div className={s.stageShade} />
          </div>
          <span className={s.stageSlit} aria-hidden="true" />
          <h2 className={s.stageTitle}><span>Give</span> <span>it</span> <span>a</span> <span><em>stage.</em></span></h2>
          <div className={s.hud}>
            <div className={s.hudTop} data-hud><span className={s.live}><i />Live</span><span>Riftfall Open<b>/</b>Grand final</span></div>
            <div className={s.hudLink} data-hud><span>Watch page</span><code>/matches/7f3c2a…</code></div>
          </div>
        </div>
      </section>

      <section className={s.manifestoWrap}>
        <p className={s.manifesto}>{manifesto.split(" ").map((word, i) => <span key={i} className={loud.has(word) ? s.loud : undefined}>{word} </span>)}</p>
      </section>

      <section className={s.story} id="how" aria-label="How it works">
        <div className={s.storySticky}>
          <div className={s.storyText}>
            <ol>{steps.map((step, i) => <li key={step.title} className={s.step}><span>0{i + 1}</span><div><h3>{step.title}</h3><p>{step.copy}</p></div></li>)}</ol>
            <div className={s.progress}><i /></div>
          </div>
          <div className={s.screen} aria-hidden="true">
            <div className={s.panel}>
              <svg viewBox="0 0 480 290" className={s.bracket}>
                {wires.map((d) => <path key={d} d={d} className={s.wire} pathLength={1} />)}
                {[["Falcon", 30], ["Kestrel", 80], ["Orion", 170], ["Zanta", 220]].map(([name, y]) => <g key={name} className={s.seed}><rect x="20" y={y} width="120" height="36" rx="8" /><text x="34" y={Number(y) + 23}>{name}</text></g>)}
                {[["Falcon", 55], ["Zanta", 195]].map(([name, y]) => <g key={name} className={s.seed}><rect x="180" y={y} width="120" height="36" rx="8" /><text x="194" y={Number(y) + 23}>{name}</text></g>)}
                <g className={s.champ}><rect x="340" y="125" width="120" height="36" rx="8" /><text x="400" y="148" textAnchor="middle">Grand final</text></g>
              </svg>
            </div>
            <div className={s.panel}>
              <div className={s.watch}><img src="/landing/arena.jpg" alt="" /><span className={s.live}><i />Live</span></div>
              <div className={s.linkBar}><code>/matches/7f3c2a…</code><span>Copy link</span></div>
            </div>
            <div className={s.panel}>
              <div className={s.market}>
                <div className={`${s.side} ${s.picked}`}><span>Falcon</span><b data-odds-a>50.2</b><i data-bar-a style={{ width: "50.2%" }} /></div>
                <div className={s.side}><span>Zanta</span><b data-odds-b>49.8</b></div>
                <span className={s.buy}>Back Falcon</span>
                <p className={s.fine}>Embedded wallet · No seed phrase · Trading closes at the bell</p>
              </div>
            </div>
            <div className={s.panel}>
              <ul className={s.checks}>
                {["Result confirmed · Falcon 1–0", "Challenge window closed", "Market settled", "Player shares paid"].map((item) => <li key={item} className={s.check}><svg viewBox="0 0 16 16"><path d="m4 8.5 2.5 2.5L12 5.5" /></svg>{item}</li>)}
              </ul>
              <span className={s.stamp}>Settled on Solana</span>
            </div>
          </div>
        </div>
      </section>

      <section className={s.tradeSection} id="trade" aria-labelledby="trade-title">
        <div className={s.tradeIntro} data-reveal>
          <h2 id="trade-title" className={s.h2}>Back your side <span className={s.quiet}>before the bell.</span></h2>
          <p className={s.body}>Every match gets a market. It closes when the match starts and settles on Solana once the result is in. Have a go, it&rsquo;s test money.</p>
        </div>
        <div data-reveal><TradeDesk /></div>
      </section>

      <section className={s.marquee} aria-label="Any game">
        {[0, 1].map((row) => <div key={row} className={`${s.marqueeRow} ${row ? s.reverse : ""}`}>
          <div className={s.marqueeTrack}>{[...games, ...games].map((g, i) => <span key={i}>{g}<i>✦</i></span>)}</div>
        </div>)}
      </section>

      <section className={s.studios} id="studios" aria-labelledby="studios-title">
        <div data-reveal>
          <h2 id="studios-title" className={s.h2}>Your game calls <span className={s.quiet}>the result.</span></h2>
          <p className={s.body}>One signed request when a match ends. Hiosis publishes the result, moves the bracket and settles the market.</p>
        </div>
        <div className={s.term}>
          <div className={s.termBar}><i /><i /><i /><span>finish.sh</span></div>
          <pre><code>
            <span data-line><b>$</b> curl -X POST $HIOSIS/matches/$ID/game-events/finish \</span>
            <span data-line>    -H &quot;X-Game-Signature: $SIG&quot; \</span>
            <span data-line>    -d &apos;{"{"} &quot;outcome&quot;: &quot;first&quot;, &quot;scores&quot;: [1, 0] {"}"}&apos;</span>
            <span data-line> </span>
            <span data-line className={s.ok}>200 · result published · bracket advanced</span>
          </code></pre>
          <span className={s.termStamp}>Falcon wins</span>
        </div>
      </section>

      <section className={s.faqWrap} id="faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className={s.h2} data-reveal>Questions</h2>
        <div className={s.faq} data-reveal>{faq.map((item) => <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>)}</div>
      </section>

      <section className={s.cta} id="join" aria-labelledby="cta-title">
        <Crowd className={s.crowd} intensity={1.35} />
        <div className={s.ctaInner}>
          <h2 id="cta-title" className={s.ctaTitle} data-reveal>Every game deserves <em>a stage.</em></h2>
          <p className={s.heroSub} data-reveal>We&rsquo;re letting players, organisers and studios in a few at a time.</p>
          <div className={s.heroForm} data-reveal><WaitlistForm /></div>
        </div>
      </section>
    </main>

    <footer className={s.footer}>
      <div className={s.giant} aria-hidden="true">{"HIOSIS".split("").map((c, i) => <span key={i}>{c}</span>)}</div>
      <div className={s.footRow}><span>Same games. Bigger possibilities.</span><span>© 2026 Immortalz Gaming · Built on Solana</span></div>
    </footer>
  </div>;
}
