// The team's skill library: short guides for jobs that only come up now and then (a landing page, a launch, emails,
// a price). Each request gets the one or two that match it, so agents know a lot without carrying all of it in
// every prompt. To teach the team something new, add one entry here; nothing else has to change.
// Written in our own words from ideas in the marketing skills by Corey Haines, which are kept in .claude/skills.
import { background } from "./compact";

export type Skill = {
  id: string;
  title: string;
  /** Words that show a request needs this skill. Matched as whole words, in any case. */
  words: string[];
  guide: string;
};

export const SKILLS: Skill[] = [
  {
    id: "paid-ads",
    title: "Running paid ads",
    words: ["ad results", "ad report", "ad budget", "ad spend", "paid ads", "google ads", "meta ads", "linkedin ads", "cost per lead", "cost per result", "cpl", "cpa", "roas", "kill rule", "scale the ads", "retargeting"],
    guide: `- Decide everything from one number, the target cost per result. Before an ad has spent about 3 times that, wait: there is too little to judge.
- Zero results after 3 times the target: pause it and drop the idea. Cost above 1.5 times the target: pause it. Between 1 and 1.5 times: watch another week.
- Run no more ads than the budget can feed: (daily budget x 14) / (2 x target cost). Keep about 80% on proven ads and 20% on tests.
- Raise a winner's budget by about 20% every 5 days, never 30% at once. Put a new ad beside a tired one instead of editing it.
- Dear results: check the page behind the ad first, then the angle, then the audience. A competitor's ad that has run 30 to 60 days is a hint that it works, not proof.`,
  },
  {
    id: "landing-page",
    title: "Landing pages that convert",
    words: ["landing page", "landing pages", "homepage", "home page", "web page", "website copy", "conversion rate", "convert visitors", "cro", "pricing page", "signup form", "contact form"],
    guide: `- One page, one goal, one button repeated at each point of decision. The headline repeats the promise of the ad or post that brought the visitor.
- Within 5 seconds a stranger can say what it is, who it is for and why it matters. On a phone, before scrolling: the promise, one proof point and the button.
- Order: promise, proof, the problem, how it works in 3 steps, what they get, answers to the main objections (price, effort, "will it work for me", "what if it does not"), the button again.
- Button text says what they get ("Get my quote"), never "Submit". Ask only for fields the next step needs.
- Use only real proof. Where there is none, write [customer quote needed] and say what to collect; never invent a review, number or logo.`,
  },
  {
    id: "email",
    title: "Email sequences",
    words: ["email", "emails", "newsletter", "welcome sequence", "drip", "nurture", "subject line", "mailing list"],
    guide: `- One email, one job, one link. Be useful first and ask later. Each email adds something the last one did not.
- Welcome series: 5 to 7 emails over two weeks. Send the promised thing at once, then a quick win, the story, proof, the main objection, one feature, the offer. Nurture series: 6 to 8 over three weeks.
- Subject: clear before clever, 40 to 60 characters, and true on its own ("Up to 40% off annual plans", not "40% off"). The preview text finishes the thought.
- Different groups get a different opening, example and next step, not just another name at the top.
- Send only to people who agreed, with an easy way to stop.`,
  },
  {
    id: "cold-outreach",
    title: "First messages to new business contacts",
    words: ["cold email", "cold emails", "cold outreach", "outbound", "outreach", "prospecting", "linkedin message", "linkedin dm"],
    guide: `- 35 to 50 words, 75 at most. The subject and first 20 words must read like a note from a colleague, because that is often all that is seen.
- Open with something real and public about them (a job post, a talk, a line on their site) that leads into the problem. Nothing real found: ask a direct question about the problem. No invented praise.
- More "you" than "we". One small ask that can be answered in one line.
- Never "I hope this finds you well", "I came across your profile" or a pitch deck in paragraphs.
- Write the messages for a person to send one by one. No bulk sending, and stop when asked.`,
  },
  {
    id: "launch",
    title: "Launching something new",
    words: ["launch", "launches", "launching", "product hunt", "new product", "new feature", "waitlist", "go to market", "grand opening"],
    guide: `- Ready to launch means it does one job, does it completely, and people would miss it. If not, cut the scope, not the quality.
- Use three kinds of channel together: owned (email list, site, community), rented (social) and borrowed (partners, creators, podcasts). Everything rented or borrowed leads people to something owned.
- Before: show the problem and the making of it, collect a waitlist, give a few people early access and gather their real words. On the day: one clear message everywhere, the demo first, and a person answering every comment. After: a proof post, answers to the questions that came up, and the next small release.
- One launch is a series of moments, so plan at least three weeks of them.`,
  },
  {
    id: "pricing-offer",
    title: "Prices and offers",
    words: ["pricing", "price", "prices", "offer", "offers", "discount", "package", "packages", "guarantee", "plans and prices", "daam", "keemat"],
    guide: `- Value goes up with a bigger wanted result and more belief that it will happen, and down with waiting and effort. Score the four, then fix the lowest first.
- A complete offer says what they get, what makes it easier or faster, what happens if it does not work, why now, its name, and how they pay.
- Price between the next best alternative and what the result is worth to the buyer. Cost is the floor. A competitor's price is a data point, not the target.
- Three packages at most, with one recommended and the difference clear in one line each.
- Suggest prices, guarantees and discounts to the owner as options. Never publish one the owner has not confirmed, and never fake a deadline or a limited number.`,
  },
  {
    id: "lead-magnet",
    title: "Free resources that bring leads",
    words: ["lead magnet", "lead magnets", "leads", "lead generation", "checklist", "free guide", "ebook", "free tool", "calculator", "quiz", "webinar"],
    guide: `- Solve one narrow problem the product also solves, in under 10 minutes, with something to use at once. "Checklist for your first wholesale order" beats "The complete guide to buying".
- Match the stage: a checklist or quiz for people learning, a comparison or assessment for people choosing, a template or calculator for people about to act.
- Ask for the email only, unless the next step truly needs more. Show a preview of what is inside before asking.
- The page: the result in the headline, a picture of it, 3 to 5 points inside, one small form. Deliver at once, then follow up with the next useful step.
- A small calculator or checker often beats a long PDF, because people come back and share it.`,
  },
  {
    id: "customer-research",
    title: "Learning from customers",
    words: ["customer research", "customer interviews", "interview", "survey", "reviews", "testimonials", "feedback", "personas", "buyer persona", "voice of customer", "target audience", "ideal customer"],
    guide: `- Look for: the job they want done, the event that started the search, what they tried before, what almost stopped them, what success looks like. Keep their exact words; those become headlines.
- Public places come first: reviews of competitors (3-star ones say most), forums, comment sections, questions people ask before buying. Then ask what is still unknown.
- Say how sure each finding is: high with 3 or more separate sources, medium with 2, low with 1. Fewer than 5 sources is not a persona yet.
- Reviewers and forums lean towards strong opinions, support messages towards problems. Say so.
- Good interview questions ask about the last time it happened, never "would you buy".`,
  },
  {
    id: "comparison",
    title: "Comparing with competitors",
    words: ["competitor", "competitors", "alternative", "alternatives", "comparison", "compare", "versus", "vs"],
    guide: `- Be fair: say who each option suits, including when the competitor is the better choice. Readers check, and honesty is what convinces them.
- "Not listed on their pricing page" is not "they do not have it". Put a date and a source on every competitor fact, and leave out what cannot be checked.
- State what changed, never guess why. Keep facts, your reading of them and your advice apart.
- Order: the difference in two sentences, a small table, what each difference means in daily use, who should choose which, how switching works, one next step.
- Note what competitors promise, to whom, and what they never mention. That gap is the opening.`,
  },
  {
    id: "creators",
    title: "Working with creators",
    words: ["influencer", "influencers", "creator", "creators", "ambassador", "ambassadors", "ugc", "sponsored post", "barter"],
    guide: `- Choose by who follows them, not how many. A few creators with 1,000 to 50,000 of the right followers usually sell better than one big name.
- Check comments against followers, sudden follower jumps, how their earlier paid posts did, and the last three months for anything that would embarrass the brand.
- Write to each one personally: which post, why them, what their audience gets, and the offer.
- Good deal: a modest fee plus commission. Agree in writing on the pieces, dates, rights to reuse the content (3 to 6 months), and the paid-partnership label.
- Brief the point and the facts, and leave the words to them. Suggest names for a person to check; never invent a creator or their numbers.`,
  },
  {
    id: "press",
    title: "Press and media",
    words: ["press", "press release", "media coverage", "journalist", "journalists", "public relations", "news story", "crisis"],
    guide: `- There must be a story: own data, a milestone, a customer's before and after, or a strong view on today's news. "We exist" is not one.
- Pitch under 150 words, to a journalist who covers this subject, with the news first and enough facts to write the story from the email. One clear ask.
- On breaking news, a good answer in the first hour beats a perfect one on day three.
- Keep a press page ready: one paragraph about the company, founder photos and bios, logos, product pictures, a real contact address.
- When something goes wrong: confirm the facts, one spokesperson, a short honest statement, the time of the next update. Injury, data loss or legal matters go to a lawyer first.`,
  },
  {
    id: "events",
    title: "Events and demos",
    words: ["event", "events", "expo", "exhibition", "conference", "trade show", "booth", "stall", "workshop", "meetup"],
    guide: `- The event is 20% of the work. Before: list who to meet and book meetings two weeks ahead, with a reason that is about them.
- During: aim for real conversations, not scanned badges. Note what each person cares about and the agreed next step. Film demos and reactions, with permission; that is a month of content.
- After: write within 24 to 48 hours about what was actually discussed. Warm contacts get one useful thing, the rest one light message at most.
- Small events with the right people usually beat huge ones. When hosting, choose a subject the buyer would come for even if they never bought.
- Posts: one before (come and see this), two during (real moments), one after (what people asked).`,
  },
  {
    id: "referrals",
    title: "Referrals and partners",
    words: ["referral", "referrals", "refer a friend", "word of mouth", "affiliate", "affiliates", "co-marketing", "partnership", "partner campaign"],
    guide: `- Ask right after a good moment: the first result, a milestone, good support. Never at sign-up.
- Make sharing one step, with a message ready to send. Reward both sides where possible, and state the reward the way it feels bigger.
- Referral means customers telling friends. Affiliate means outsiders earning commission. Pick one to start with.
- For a partner campaign, find a company with the same buyers and no overlap in products, and agree on who does what, who gets the contacts and how it is measured.
- Watch how many customers refer, how many of those join, and the cost per new customer next to other channels.`,
  },
  {
    id: "retention",
    title: "Keeping customers",
    words: ["churn", "retention", "cancel", "cancellation", "win back", "win-back", "loyalty", "repeat customers", "repeat purchase", "onboarding", "activation"],
    guide: `- Find the first real result a new customer gets, and make everything in the first days lead to it. One goal per step, doing instead of reading.
- Ask one question when someone leaves, then answer that reason: not using it needs help or a pause, too expensive needs a smaller plan, a missing feature needs an honest answer. A discount does not fix disuse.
- Leaving must stay easy. Offers to stay are optional and never hide the way out.
- Failed payments cause many losses and are the easiest to fix, with reminders and another try.
- For repeat sales, write when the product is about to run out or the next need appears, not on a fixed calendar.`,
  },
  {
    id: "community",
    title: "Building a community",
    words: ["community", "communities", "discord", "whatsapp group", "facebook group", "telegram group", "forum"],
    guide: `- Build it around who the members are, not around the product. Each visit should give the member something: knowledge, people, recognition or a say.
- Start with 20 to 50 people invited one by one, and 5 to 10 posts that show the tone. Open it to everyone only when people already talk.
- At first a real person answers every post and welcomes every member by name. Pick one weekly habit and keep it.
- Growing: look at where people go quiet, give newcomers one clear first step, and show members' wins in public.
- In other people's communities, help first and follow their rules. No fake accounts, no planted praise.`,
  },
  {
    id: "messaging",
    title: "WhatsApp and SMS",
    words: ["whatsapp", "sms", "text message", "text messages", "broadcast", "abandoned cart"],
    guide: `- Use it for what cannot wait a day: an order update, a booking reminder, a short offer to people who asked for offers. The rest belongs in email.
- Only to people who agreed to get messages, with a simple way to stop in each promotional one.
- On WhatsApp a business can write freely only within 24 hours of the customer's last message; after that it needs an approved template, and each marketing template is charged. Blocks and reports reduce how many people it can reach.
- One message: who it is from, one point, one action, under about 300 characters. Local daytime only.
- Reminders for an unfinished order: one within the first hours, one the next day, then stop.`,
  },
  {
    id: "measurement",
    title: "Measuring marketing",
    words: ["tracking", "utm", "google analytics", "ga4", "attribution", "conversion tracking", "pixel", "dashboard", "kpi", "kpis", "a/b test", "ab test", "split test"],
    guide: `- Start from the decision: what will be done differently if the number is high or low? Track only what answers that.
- Name events and links the same way every time (lowercase, object then action, one list of allowed sources).
- Divide only numbers from the same closed period. A person still inside the trial or buying period is pending, not lost.
- What the data shows is a finding; why it happened is a guess until checked. Say which is which, and what would confirm it.
- Platforms each claim the same sale. Compare them with real orders and with asking customers how they heard of you.
- A test changes one thing, has its size and end date set first, and is not stopped the first day it looks good.`,
  },
];

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const matchers = SKILLS.map((s) => ({ skill: s, words: s.words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, "iu")) }));

/** The skills a request needs, best match first. Most requests need none. */
export function skillsFor(text: string, max = 2): Skill[] {
  return matchers
    .map(({ skill, words }) => ({ skill, hits: words.filter((w) => w.test(text)).length }))
    .filter((m) => m.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, max)
    .map((m) => m.skill);
}

/** Their guides, ready for an agent's instructions, or "" when none fit. Left out for a provider with a small plan. */
export function skillText(text: string, max = 2): string {
  return skillsFor(text, max)
    .map((s) => background(`Know-how for this job: ${s.title}. Use what fits; the task, its format and the company's facts come first`, s.guide))
    .join("\n");
}
