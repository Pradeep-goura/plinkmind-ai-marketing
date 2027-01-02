// What the product does, beside the login and sign-up forms. Always dark, like the side menu.
import type { ReactNode } from "react";

type Kind = "Reel" | "Post" | "Carousel" | "Article" | "Ad";

// Each drawing fills its tile. Same flat shapes and brand colours, so the week reads as one campaign.
const ART: Record<Kind, ReactNode> = {
  Reel: (
    <svg viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="90" height="160" fill="#a30c25" />
      <circle cx="62" cy="46" r="15" fill="#ff8b9b" />
      <path d="M0 160V112L28 72l22 30 14-18 26 34v42z" fill="#4a0711" />
      <path d="M36 66v28l24-14z" fill="#fff" />
    </svg>
  ),
  Post: (
    <svg viewBox="0 0 80 100" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="80" height="100" fill="#d9dade" />
      <path d="M16 100V54a24 24 0 0 1 48 0v46z" fill="#c8102e" />
      <path d="M28 100V58a12 12 0 0 1 24 0v42z" fill="#2a1016" />
    </svg>
  ),
  Carousel: (
    <svg viewBox="0 0 80 100" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="80" height="100" fill="#3a3a41" />
      <rect x="12" y="22" width="42" height="56" rx="3" fill="#f2f2f3" />
      <rect x="58" y="22" width="42" height="56" rx="3" fill="#8a8d93" />
      <path d="M12 78V62l14-16 12 13 6-6 10 11v14z" fill="#c8102e" />
      <circle cx="34" cy="89" r="2.5" fill="#fff" /><circle cx="42" cy="89" r="2.5" fill="#8a8d93" /><circle cx="50" cy="89" r="2.5" fill="#8a8d93" />
    </svg>
  ),
  Article: (
    <svg viewBox="0 0 80 90" preserveAspectRatio="xMidYMin slice" className="h-full w-full">
      <rect width="80" height="90" fill="#f2f2f3" />
      <path d="M12 16h48M12 25h34" stroke="#17171a" strokeWidth="5" />
      <path d="M12 42h56M12 51h56M12 60h50M12 69h56M12 78h38" stroke="#8a8d93" strokeWidth="2.5" />
    </svg>
  ),
  Ad: (
    <svg viewBox="0 0 80 80" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="80" height="80" fill="#2a1016" />
      <path d="M14 46 40 14l26 32" fill="none" stroke="#c8102e" strokeWidth="5" />
      <rect x="20" y="56" width="40" height="12" rx="6" fill="#fff" />
    </svg>
  ),
};
// So no two reels or posts in the week look the same.
const REEL_ROOM = (
  <svg viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="90" height="160" fill="#d9dade" />
    <path d="M0 118h90v42H0z" fill="#8a8d93" />
    <path d="M18 136v-28a8 8 0 0 1 8-8h38a8 8 0 0 1 8 8v28z" fill="#c8102e" />
    <path d="M45 0v34M30 48a15 15 0 0 1 30 0z" stroke="#17171a" strokeWidth="2" fill="#17171a" />
    <path d="M36 66v28l24-14z" fill="#fff" />
  </svg>
);
const REEL_CUBE = (
  <svg viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="90" height="160" fill="#2a1016" />
    <path d="M45 40 78 59v38L45 116 12 97V59z" fill="#c8102e" />
    <path d="M45 78 78 59v38L45 116z" fill="#7c0a1d" /><path d="M45 40 78 59 45 78 12 59z" fill="#ff8b9b" />
    <path d="M36 66v28l24-14z" fill="#fff" />
  </svg>
);
const POST_HEADSET = (
  <svg viewBox="0 0 80 100" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="80" height="100" fill="#c8102e" />
    <path d="M16 46a24 24 0 0 1 48 0" fill="none" stroke="#f2f2f3" strokeWidth="5" />
    <path d="M12 44h56a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H51l-7-8h-8l-7 8H12a5 5 0 0 1-5-5V49a5 5 0 0 1 5-5z" fill="#17171a" />
  </svg>
);
const SHAPE: Record<Kind, string> = { Reel: "aspect-[9/16]", Post: "aspect-[4/5]", Carousel: "aspect-[4/5]", Article: "aspect-[8/9]", Ad: "aspect-square" };

const WEEK: { day: string; items: Kind[]; art?: ReactNode }[] = [
  { day: "Mon", items: ["Reel"] },
  { day: "Tue", items: ["Post", "Ad"] },
  { day: "Wed", items: ["Carousel"] },
  { day: "Thu", items: ["Reel"], art: REEL_ROOM },
  { day: "Fri", items: ["Article", "Ad"] },
  { day: "Sat", items: ["Post"], art: POST_HEADSET },
  { day: "Sun", items: ["Reel"], art: REEL_CUBE },
];

const WORK: { title: string; text: string }[] = [
  { title: "Studies your market", text: "Paste your website link. It reads your site and looks into your customers and competitors." },
  { title: "Plans the work", text: "Your goal becomes a dated plan: what to post, where, and for whom." },
  { title: "Makes everything", text: "Captions, pictures, carousels, reels with voice-over, and blog articles in your brand’s look." },
  { title: "Checks and publishes", text: "A reviewer checks every piece. Posts go out to Instagram, LinkedIn, Buffer or your blog." },
  { title: "Prepares your ads", text: "Get picture and video ads ready for Meta. They run only when you confirm a budget." },
  { title: "Learns from results", text: "See what worked in a plain report, with the next step to take." },
];

/** One goal turning into a week of content: the product in one picture. */
function WeekExample() {
  let n = 0;
  return (
    <figure>
      <figcaption className="text-rail-text">
        For example, you type: <span className="text-white">“Get more people to book our virtual tour.”</span> Your week fills up.
      </figcaption>
      <ol className="mt-5 grid grid-cols-7 gap-1.5 sm:gap-3">
        {WEEK.map(({ day, items, art }) => (
          <li key={day} className="min-w-0">
            <p className="border-b border-line-strong pb-1.5 text-[13px] text-rail-text">{day}</p>
            {items.map((kind) => (
              <div key={kind} className="feed-in mt-2.5" style={{ animationDelay: `${300 + n++ * 110}ms` }}>
                <div aria-hidden className={`overflow-hidden rounded-[5px] ${SHAPE[kind]}`}>{art ?? ART[kind]}</div>
                <p className="mt-1 text-[11px] leading-tight text-rail-text sm:text-[13px]">{kind}</p>
              </div>
            ))}
          </li>
        ))}
      </ol>
    </figure>
  );
}

/** The login and sign-up pages: the product on the left, the form on the right. On a phone the form comes right after the headline. */
export function WithProductIntro({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)] lg:grid-rows-[auto_1fr]">
      <header className="rail bg-rail px-6 pb-8 pt-7 text-white sm:px-10 lg:px-14 lg:pb-10 lg:pt-12">
        <div className="mx-auto max-w-[820px]">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-white.svg" alt="Plinkmind logo" className="h-9 w-auto" />
            <p className="font-display text-[15px] font-semibold leading-tight">Plinkmind<br />AI Marketing</p>
          </div>
          <h1 className="mt-8 text-[clamp(2.25rem,5vw,4.25rem)] leading-[1.02] tracking-[-0.035em] lg:mt-12">Give it a goal. It&nbsp;does your marketing.</h1>
          <p className="mt-4 max-w-[56ch] text-[17px] text-rail-text">A team of AI agents plans, writes, designs, publishes and reports. You decide how much they do without asking you.</p>
        </div>
      </header>
      <section className="flex items-center justify-center border-line bg-surface p-6 py-10 lg:sticky lg:top-0 lg:row-span-2 lg:h-dvh lg:overflow-y-auto lg:border-l lg:p-10">{children}</section>
      <section aria-label="What it does" className="rail bg-rail px-6 pb-14 pt-10 text-white sm:px-10 lg:px-14 lg:pt-0">
        <div className="mx-auto max-w-[820px]">
          <WeekExample />
          <h2 className="mt-14 text-2xl font-medium">What the team does for you</h2>
          <dl className="mt-6 grid gap-x-12 gap-y-7 sm:grid-cols-2">
            {WORK.map((w) => (
              <div key={w.title}>
                <dt className="text-[17px] font-semibold">{w.title}</dt>
                <dd className="mt-1 text-rail-text">{w.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </main>
  );
}
