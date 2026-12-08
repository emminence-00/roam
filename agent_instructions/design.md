Roam — DESIGN.md

Design system for the Roam website and app. Built around the pixel logo (/roam_), for shadcn/ui + Tailwind v4 + Next.js. Hand this file to the coding agent as the source of truth. If a screen needs a choice this file doesn't cover, pick the quieter option.

Roam is an explorer that goes out, finds things, and comes back with notes. The look follows from that.

Nightshift (dark) is the native mode. Deep violet-black, cream type, violet for action. This is the logo's home.
Field Notes (light) is the daytime mode. Cool paper-white, ink type, a deeper violet. Fully polished, never an afterthought.
The logo supplies the personality; everything else stays quiet. Three signature moves, used with discipline:
Hard offset shadow (the logo's extruded pixel shadow) on things you can press.
The blinking _ cursor as Roam's "working" indicator and brand motif.
Pixel display type for a few big moments only.

Principles

One loud moment per screen. Everything around it is calm.
Hard shadow means pressable. No blurred drop shadows anywhere.
Evidence is always visible. Every insight carries a measured, inferred, unknown or mocked label.
Speed is design. Budgets in section 9 are requirements, not goals.
Chat is the product. Agent activity lives in the thread, not in a dashboard.

Voice: short, plain verbs, sentence case, honest about uncertainty. "Roam found 5 signals" not "Leveraging AI-powered insights".

2. Logo

Files are in roam-brand.zip. The logo is drawn on a pixel grid (133 × 37 cells).

Use	File	Notes
Header on dark theme	logo-dark.svg	transparent background
Header on light theme	logo-light.svg	transparent background
Browser tab / app icon	favicon/*	compass-only, black tile, redrawn for 16px
Compact header (mobile), avatar, agent message icon	favicon/favicon.svg at 24 or 32px	

Rules

Render at whole multiples of the grid so the pixels stay sharp: 133 × 37 px (1x) is the header size. 2x is 266 × 74 for hero use. Never scale to odd sizes such as 120 px wide.
Set explicit width and height, and add image-rendering: pixelated on any PNG.
Clear space: at least half the height of the letter "r" on every side.
Don't recolor, rotate, add gradients or drop shadows, or remove the _. Use only the dark and light files.
Below 640px wide, switch the header to the compass icon only.
tsx
<img src="/logo-light.svg" width={133} height={37} alt="roam" className="block dark:hidden" />
<img src="/logo-dark.svg"  width={133} height={37} alt="roam" className="hidden dark:block" />

Next.js favicon conventions: put favicon.ico, icon.svg (the favicon SVG) and apple-icon.png (the apple-touch icon) in app/.

3. Color
Brand palette
Name	Hex	Role
Night 950	#0A0813	dark background
Night 800	#1E1A33	dark raised surfaces
Cream	#F5EEDC	dark-mode text (the logo's cream)
Violet	#8B6CF2	primary in dark, agent activity
Violet 600	#6B4AE0	primary in light
Violet 300	#B9A6FF	focus ring (dark), highlights
Violet 900	#3A2A8C	the logo's shadow, dark --pixel-shadow
Ink	#1B1533	light-mode text
Paper	#FAF9FE	light background (cool, not cream)
Evidence colors

These come from the pitch-deck palette (sage, steel, coral), so the deck and the product match.

Label	Meaning	Dark	Light
measured	came from a real tool result or metric	#C9E2A3	#3F7A1F
inferred	reasoned from sources, not directly measured	#B3D3E8	#2B6592
unknown	no evidence yet	#E2917E	#B5513B
mocked	demo data, always labeled	neutral, dashed outline	neutral, dashed outline

Rules

Violet is for the primary action and agent activity only. Don't use it as decoration.
Evidence colors carry meaning only. Never use them for decoration, and never as the only signal (the label text and glyph always show).
Dark mode is not an inversion: surfaces get lighter as they rise (950 → card → popover), borders do the separating.

Contrast (WCAG, computed): body text on background 17:1 dark / 16.7:1 light; muted text 8.2:1 dark / 5.8:1 light; primary button text 5.2:1 dark / 5.7:1 light; evidence colors on cards 5.0:1 or better in both themes. Borders are decorative (about 1.3:1) and must not be the only way a control is identified: inputs also get a visible focus ring.

app/globals.css
css
@import "tailwindcss";
@import "tw-animate-css";

@custom-variant dark (&:is(.dark *));

@keyframes blink { 50% { opacity: 0; } }

@theme inline {
  --font-sans: var(--font-instrument-sans), ui-sans-serif, system-ui, sans-serif;
  --font-display: var(--font-pixelify), ui-monospace, monospace;
  --font-mono: var(--font-jetbrains-mono), ui-monospace, monospace;

  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);

  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);

  /* Roam additions */
  --color-measured: var(--measured);
  --color-inferred: var(--inferred);
  --color-unknown: var(--unknown);

  --shadow-pixel-sm: 2px 2px 0 0 var(--pixel-shadow);
  --shadow-pixel: 3px 3px 0 0 var(--pixel-shadow);
  --shadow-pixel-lg: 4px 4px 0 0 var(--pixel-shadow);

  --ease-snap: cubic-bezier(0.2, 0.9, 0.3, 1);
  --animate-blink: blink 1.06s steps(1) infinite;
}

:root {
  --radius: 0.5rem;
  --background: oklch(0.984 0.007 295);
  --foreground: oklch(0.221 0.057 290);
  --card: oklch(1.000 0.000 90);
  --card-foreground: oklch(0.221 0.057 290);
  --popover: oklch(1.000 0.000 90);
  --popover-foreground: oklch(0.221 0.057 290);
  --primary: oklch(0.534 0.215 287);
  --primary-foreground: oklch(1.000 0.000 90);
  --secondary: oklch(0.952 0.019 296);
  --secondary-foreground: oklch(0.221 0.057 290);
  --muted: oklch(0.962 0.012 296);
  --muted-foreground: oklch(0.504 0.074 290);
  --accent: oklch(0.926 0.040 295);
  --accent-foreground: oklch(0.221 0.057 290);
  --destructive: oklch(0.551 0.190 27);
  --border: oklch(0.908 0.029 297);
  --input: oklch(0.871 0.039 295);
  --ring: oklch(0.627 0.193 290);
  --chart-1: oklch(0.534 0.215 287);
  --chart-2: oklch(0.520 0.137 137);
  --chart-3: oklch(0.490 0.094 245);
  --chart-4: oklch(0.558 0.135 34);
  --chart-5: oklch(0.221 0.057 290);
  --sidebar: oklch(0.965 0.012 296);
  --sidebar-foreground: oklch(0.221 0.057 290);
  --sidebar-primary: oklch(0.534 0.215 287);
  --sidebar-primary-foreground: oklch(1.000 0.000 90);
  --sidebar-accent: oklch(0.926 0.040 295);
  --sidebar-accent-foreground: oklch(0.221 0.057 290);
  --sidebar-border: oklch(0.908 0.029 297);
  --sidebar-ring: oklch(0.627 0.193 290);

  --measured: oklch(0.520 0.137 137);
  --inferred: oklch(0.490 0.094 245);
  --unknown: oklch(0.558 0.135 34);
  --pixel-shadow: oklch(0.833 0.092 294);
}

.dark {
  --background: oklch(0.144 0.024 292);
  --foreground: oklch(0.950 0.025 89);
  --card: oklch(0.182 0.034 291);
  --card-foreground: oklch(0.950 0.025 89);
  --popover: oklch(0.199 0.043 288);
  --popover-foreground: oklch(0.950 0.025 89);
  --primary: oklch(0.627 0.193 290);
  --primary-foreground: oklch(0.144 0.024 292);
  --secondary: oklch(0.236 0.047 290);
  --secondary-foreground: oklch(0.950 0.025 89);
  --muted: oklch(0.216 0.041 291);
  --muted-foreground: oklch(0.730 0.052 294);
  --accent: oklch(0.290 0.079 288);
  --accent-foreground: oklch(0.950 0.025 89);
  --destructive: oklch(0.734 0.163 26);
  --border: oklch(0.294 0.059 288);
  --input: oklch(0.335 0.073 286);
  --ring: oklch(0.775 0.126 293);
  --chart-1: oklch(0.627 0.193 290);
  --chart-2: oklch(0.879 0.087 126);
  --chart-3: oklch(0.850 0.045 237);
  --chart-4: oklch(0.735 0.103 34);
  --chart-5: oklch(0.950 0.025 89);
  --sidebar: oklch(0.157 0.029 293);
  --sidebar-foreground: oklch(0.950 0.025 89);
  --sidebar-primary: oklch(0.627 0.193 290);
  --sidebar-primary-foreground: oklch(0.144 0.024 292);
  --sidebar-accent: oklch(0.236 0.047 290);
  --sidebar-accent-foreground: oklch(0.950 0.025 89);
  --sidebar-border: oklch(0.294 0.059 288);
  --sidebar-ring: oklch(0.775 0.126 293);

  --measured: oklch(0.879 0.087 126);
  --inferred: oklch(0.850 0.045 237);
  --unknown: oklch(0.735 0.103 34);
  --pixel-shadow: oklch(0.370 0.154 283);
}

@layer base {
  * { @apply border-border outline-ring/50; }
  body { @apply bg-background text-foreground font-sans antialiased; }
  ::selection { background: var(--primary); color: var(--primary-foreground); }
}

/* Chamfered corners for FILLED chips, avatars and tiles only.
   clip-path cuts borders and shadows, so never combine with either. */
@utility pixel-corners {
  clip-path: polygon(
    0 4px, 2px 4px, 2px 2px, 4px 2px, 4px 0,
    calc(100% - 4px) 0, calc(100% - 4px) 2px, calc(100% - 2px) 2px, calc(100% - 2px) 4px, 100% 4px,
    100% calc(100% - 4px), calc(100% - 2px) calc(100% - 4px), calc(100% - 2px) calc(100% - 2px), calc(100% - 4px) calc(100% - 2px), calc(100% - 4px) 100%,
    4px 100%, 4px calc(100% - 2px), 2px calc(100% - 2px), 2px calc(100% - 4px), 0 calc(100% - 4px)
  );
}

/* Roam's "working" indicator and brand motif: the logo's underscore. */
.roam-cursor {
  display: inline-block;
  width: 0.6em;
  height: 0.2em;
  margin-left: 0.15em;
  background: var(--primary);
  box-shadow: 1px 1px 0 var(--pixel-shadow);
  animation: var(--animate-blink);
}

@media (prefers-reduced-motion: reduce) {
  *, ::before, ::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
4. Typography
Role	Font	Used for
Display	Pixelify Sans (600–700)	hero headline, big stat numerals, empty-state titles. Nothing else.
UI + text	Instrument Sans (400–700)	all headings below the hero, body, buttons, forms
Data	JetBrains Mono (400–500)	run logs, tool calls, IDs, UTM links, code

Pixelify looks crispest at multiples of 16px (16, 32, 48, 64). Don't use it for paragraphs or for more than two lines.

Style	Font	Size / line	Weight
Hero	Pixelify	64/64 desktop, 40/44 mobile	700
H1	Instrument	36/40	600
H2	Instrument	28/34	600
H3	Instrument	20/28	600
Body	Instrument	16/26, max 68ch	400
UI	Instrument	14/20	500
Small	Instrument	12/16	400
Data	JetBrains Mono	13/20	400
Sentence case everywhere. No all-caps tracked eyebrow labels above headings.
Number things only when they are a sequence (the four loop steps, a stepped setup). Don't number feature lists.
Tabular numbers (tabular-nums) for metrics.
tsx
// app/layout.tsx
import { Instrument_Sans, Pixelify_Sans, JetBrains_Mono } from "next/font/google";
const sans  = Instrument_Sans({ subsets: ["latin"], variable: "--font-instrument-sans", display: "swap" });
const pixel = Pixelify_Sans({ subsets: ["latin"], variable: "--font-pixelify", display: "swap" });
const mono  = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains-mono", display: "swap" });
// <html lang="en" suppressHydrationWarning className={`${sans.variable} ${pixel.variable} ${mono.variable}`}>

Theme provider: next-themes with attribute="class". Marketing site: defaultTheme="dark". App: defaultTheme="system". Both themes must be reviewed for every screen.

5. Shape, depth, spacing
Spacing: 4px base. Page container max-w-[1120px], px-5 md:px-8. Section padding py-20 md:py-28. Chat column max-w-[720px].
Radius: 0.5rem base (8px). Pills are not used. Filled chips and avatars can use pixel-corners.
Borders: 1px border-border. Surfaces separate by border plus the lightness steps, not by blur.
Elevation = hard shadow. shadow-pixel-sm (2px), shadow-pixel (3px), shadow-pixel-lg (4px). Use it on primary buttons, outline buttons, the approval card, and the hero log card. Nothing else casts a shadow. Popovers and menus use border only.
Press behavior: a pressed control moves by its shadow's offset and drops the shadow, so it feels like it sank into the page.
6. Motion
What	Duration	Easing
hover, press, toggle	90–100ms	ease-snap
popover, dropdown, tooltip	140ms	ease-snap
sheet, dialog	200ms	ease-snap
cursor blink	1.06s loop	steps(1)
Nothing animates longer than 240ms.
Streaming text appears as it arrives. No per-line fade-in.
One orchestrated moment: on first visit the hero headline types in with steps(), then the _ cursor settles and blinks. It plays once.
Banned: scroll-triggered fade-ups, parallax, hover lift on cards, gradient washes, looping decorative animation.
prefers-reduced-motion turns off blink, typing and press translation (handled in globals.css).
7. shadcn setup
bash
npx shadcn@latest init
npx shadcn@latest add button card input textarea badge tabs sheet dialog dropdown-menu command sonner skeleton tooltip sidebar scroll-area separator avatar switch select popover collapsible table chart

components.json: "cssVariables": true, "baseColor": "neutral" (our tokens override it), "css": "app/globals.css", icon library lucide. Don't hardcode hex values in components; use tokens only.

Component mapping

Need	Use
Chat composer	Textarea + Button, auto-grow, / commands via Command
Tool-call row ("Searched Reddit · 12 results · 1.4s")	Collapsible, mono text, collapsed by default
Approval card	Card with shadow-pixel, three buttons
Run controls (pause, resume, stop)	Button group in the top bar
Evidence label	Badge + Tooltip (see below)
Command palette	Command inside Dialog, opens on ⌘K
App navigation	Sidebar (collapsible to icons); Sheet on mobile
Campaign list	Table, rows are keyboard-navigable
Metrics	shadcn chart (Recharts) using chart-1..5
Toasts	Sonner, with an Undo action
Loading	Skeleton after 300ms, .roam-cursor for agent work
Button variants (edit components/ui/button.tsx)
ts
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium " +
  "transition-[transform,box-shadow,background-color,color] duration-100 ease-snap outline-none " +
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background " +
  "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-pixel hover:bg-primary/90 " +
          "active:translate-x-[3px] active:translate-y-[3px] active:shadow-none",
        outline:
          "border border-border bg-card shadow-pixel-sm hover:bg-accent " +
          "active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        destructive: "bg-destructive text-white hover:bg-destructive/90",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-11 px-4 sm:h-10",
        sm: "h-9 px-3",
        lg: "h-12 px-6 text-base",
        icon: "size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
);
Evidence badge
tsx
const kinds = {
  measured: "text-measured border-measured/40 bg-measured/10",
  inferred: "text-inferred border-inferred/40 bg-inferred/10",
  unknown:  "text-unknown border-unknown/40 bg-unknown/10",
  mocked:   "text-muted-foreground border-dashed border-border bg-transparent",
} as const;

const meaning = {
  measured: "From a real tool result or metric.",
  inferred: "Reasoned from sources, not directly measured.",
  unknown:  "No evidence yet.",
  mocked:   "Demo data, not real.",
} as const;

export function EvidenceBadge({ kind }: { kind: keyof typeof kinds }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className={cn("gap-1.5 rounded-sm font-mono text-xs font-normal", kinds[kind])}>
          <span aria-hidden className={cn(
            "size-2 border border-current",
            kind === "measured" && "bg-current",
            kind === "inferred" && "bg-[linear-gradient(90deg,currentColor_50%,transparent_50%)]",
          )} />
          {kind}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{meaning[kind]}</TooltipContent>
    </Tooltip>
  );
}

The glyph shape (solid, half, hollow) and the label text mean evidence is never conveyed by color alone.

8. Layout and patterns
Marketing site
┌──────────────────────────────────────────────────────────┐
│ [logo]            How it works   Evidence   [Start roaming]│  56px, sticky, border-b
├──────────────────────────────────────────────────────────┤
│  Growth, without                ┌───────────────────────┐ │
│  the guesswork._                │ run log (mono card,   │ │  HERO
│  Roam finds demand, tests...    │ shadow-pixel-lg,      │ │  one loud moment:
│  [Start roaming] [Watch a run]  │ evidence badges)      │ │  headline + live log
│                                 └───────────────────────┘ │
├──────────────────────────────────────────────────────────┤
│  The loop: 1 Sense → 2 Decide → 3 Ship → 4 Learn          │  numbered: it is a sequence
├──────────────────────────────────────────────────────────┤
│  Honest evidence: three real example insights + badges    │
├──────────────────────────────────────────────────────────┤
│  What makes it different: 5 grouped cards, not 11         │
├──────────────────────────────────────────────────────────┤
│  You stay in control: approval card, pause/stop, logs     │
├──────────────────────────────────────────────────────────┤
│  Final CTA                      footer: compass icon + _  │
└──────────────────────────────────────────────────────────┘
Hero copy (from the deck): "Growth, without the guesswork." Subline: "Roam discovers demand, tests creative on Instagram and TikTok, and changes its next move based on what actually happened."
Primary CTA "Start roaming", secondary "Watch a run" (outline).
Grouping the 11 differentiators into 5 cards: Finds demand (discovery, outside-category tests) · Learns from outcomes (outcome learning, memory loop) · Creates differently (pattern-level creativity, human-style exploration) · Honest about evidence · You're in control (approval, pause, logs, chat-first, Instagram and TikTok focus, extensible tools).
The hero log card shows a short typed run, for example scout  14 signals from r/smallbusiness  [measured] / decide  test "price anchoring" mechanic  [inferred] / learn  last hook lost 40% hold rate  [measured].
App shell
┌────────────┬───────────────────────────────────┬──────────────┐
│ [compass]  │ ● Running · Run 14    [Pause][Stop]│  Activity    │
│ New run    ├───────────────────────────────────┤  (Sheet,     │
│ Campaigns  │                                   │   toggle with│
│  · Run 14  │   roam: Found 5 signals           │   ⌘.  )      │
│  · Run 13  │   [Signal cards + badges]         │              │
│ Integr.    │   ▸ Searched Reddit · 12 · 1.4s   │  tool calls  │
│ Memory     │   ┌ Draft ─────────────────────┐  │  log lines   │
│ Settings   │   │ hook, caption   [measured] │  │  budget used │
│            │   │ [Approve] [Edit] [Reject]  │  │              │
│ [theme]    │   └────────────────────────────┘  │              │
│            ├───────────────────────────────────┤              │
│            │ Ask Roam, or type /      [Send ⏎]  │              │
└────────────┴───────────────────────────────────┴──────────────┘
 260px           chat column max 720px, centered      320px
Pause and Stop stay visible in the top bar whenever a run is active. They are never inside a menu.
Agent messages: compass icon + "roam", then text, then inline cards. Tool calls are collapsed single lines.
Lesson card: after each measured run, Roam posts "What changed because of last run" with before/after and an evidence badge. This is the proof of the memory loop and should be visually distinct (violet left border).
Mobile: sidebar becomes a Sheet, activity panel becomes a bottom Sheet, composer is pinned to the bottom, touch targets are at least 44px.
States
State	Pattern
Empty	Pixel-font title "No runs yet" + one line + one primary button ("Tell Roam your niche")
Working	Step label + .roam-cursor, e.g. "Scouting Reddit_"
Paused	Amber-free banner: muted surface, "Paused. Roam won't act until you resume." + Resume button
Awaiting approval	Card pinned above the composer, count in the sidebar
Error	What happened, what Roam did about it, a Retry button. No apologies.

Microcopy: "Approve and schedule", "Pause run", "Stop run", "Undo". Same verb everywhere an action appears; the toast after "Approve and schedule" says "Scheduled".

9. Snappy UX rules

Budgets

UI response to any click or keypress: under 100ms. Use optimistic updates for approve, reject, pause and resume, and roll back with a toast on failure.
First streamed token or first step chip within 1s of sending. Show the step ("Scouting Reddit…") before the model finishes thinking.
Skeletons only after 300ms. No full-page spinners. Agent work uses the _ cursor.
Route changes feel instant: prefetch links, keep the sidebar mounted, preserve scroll and composer draft.
Marketing page: first-load JS under 180 KB gzipped, no layout shift (fonts via next/font), logo as inline or img SVG.

Keyboard

Keys	Action
⌘K	command palette (run campaign, pause, switch campaign, toggle theme)
/	focus composer; typing / there opens commands (/run, /pause, /why)
⌘⏎	send
A / E / R	approve / edit / reject when an approval card is focused
⌘.	toggle activity panel
Esc	close any overlay

Behaviors

Undo beats confirm. Use a toast with Undo (8s) for reject, archive and edits. Only Stop run gets a confirm dialog.
Streaming keeps scroll anchored to the bottom unless the person scrolls up; then show a "Jump to latest" button.
Selected campaign, tab and filters live in the URL.
Every list row and card is reachable and operable by keyboard.
Respect the "human stays in control" promise in the UI: no publish happens without an approval card the person acted on, and the approval card shows exactly what will post, where, and when.
10. Accessibility
Focus ring on every interactive element: focus-visible:ring-2 ring-ring ring-offset-2 ring-offset-background.
Evidence is never color-only: label text and glyph shape always show.
Streaming chat region uses aria-live="polite". The blinking cursor is aria-hidden.
Touch targets at least 44px on mobile.
Pixel font only for display text, never body copy.
Both themes pass AA for text; re-check any new color pair before shipping.
11. Do / don't
Do	Don't
Use tokens (bg-card, text-muted-foreground)	Hardcode hex in components
Hard pixel shadow on pressable things	Blur shadows, glows, glassmorphism
One pixel-font moment per screen	Pixel font in nav, buttons or paragraphs
Label every insight with evidence	Show a number without saying where it came from
Sentence case, plain verbs	ALL CAPS labels, "AI-powered", exclamation marks
Put controls where the work is (inline in chat)	Send the user to a separate dashboard
Violet for action and agent activity	Violet on decorative shapes or gradients
Test both themes	Ship a screen reviewed in one theme only
12. Build order for the coding agent
npx shadcn@latest init, paste the globals.css above, add fonts, wire next-themes, drop in the logo and favicon files.
Edit button.tsx, add EvidenceBadge, add .roam-cursor.
Build the app shell first (sidebar, top bar with run controls, chat column, composer, ⌘K). The product is the chat.
Build the approval card, signal card, lesson card and tool-call row as components.
Build the marketing page from the wireframe in section 8.
Check against the budgets in section 9 and the do/don't table. Review light and dark side by side at 375px and 1280px.

Before finishing any screen, remove one decorative element.