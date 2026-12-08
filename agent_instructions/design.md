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
Evidence is always visible. Every number comes from the platform API, and anything derived is labeled.
Speed is design. Budgets in section 9 are requirements, not goals.
The canvas is the product. Agent activity lives in the canvas, not in a dashboard of panels.

Voice: short, plain verbs, sentence case, honest about uncertainty. "Roam wrote 4 ads" not "Leveraging AI-powered insights".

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
Composer	Textarea + Button, auto-grow
Step trail	Stacked rows: status mark, label, one line of detail
Creative card	Card with the rendered ad image, editable hook and caption, and the action row
Approval gate	One loud primary button ("Approve & publish all")
Status label	Badge + Tooltip (see below)
App navigation	Two tabs in the header: Agent, Results
Settings	Dialog with tabs: Models, Platforms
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
Status badge
tsx
const kinds = {
  draft:     "text-muted-foreground border-border bg-transparent",
  approved:  "text-primary border-primary/40 bg-primary/10",
  published: "text-measured border-measured/40 bg-measured/10",
  failed:    "text-destructive border-destructive/40 bg-destructive/10",
} as const;

const meaning = {
  draft:     "Waiting for your approval.",
  approved:  "Approved, ready to publish.",
  published: "Live on the platform.",
  failed:    "The platform rejected it.",
} as const;

export function StatusBadge({ kind }: { kind: keyof typeof kinds }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className={cn("gap-1.5 rounded-sm font-mono text-xs font-normal", kinds[kind])}>
          {kind}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{meaning[kind]}</TooltipContent>
    </Tooltip>
  );
}

The label text means status is never conveyed by color alone.

8. Layout and patterns
Marketing site
┌──────────────────────────────────────────────────────────┐
│ [logo]            How it works   Results   [Start roaming]│  56px, sticky, border-b
├──────────────────────────────────────────────────────────┤
│  Ads, without                     ┌───────────────────────┐ │
│  the guesswork._                  │ agent card (mono,     │ │  HERO
│  Roam turns a product photo...    │ shadow-pixel-lg)      │ │  one loud moment:
│  [Start roaming] [See it work]    │                       │ │  headline + agent card
│                                   └───────────────────────┘ │
├──────────────────────────────────────────────────────────┤
│  The loop: 1 Look → 2 Write → 3 Render → 4 Publish → 5 Learn│  numbered: it is a sequence
├──────────────────────────────────────────────────────────┤
│  Real output: a rendered ad, not a mock                     │
├──────────────────────────────────────────────────────────┤
│  What makes it different: 5 grouped cards, not 11         │
├──────────────────────────────────────────────────────────┤
│  You stay in control: one approval, daily cap, kill switch │
├──────────────────────────────────────────────────────────┤
│  Final CTA                      footer: compass icon + _  │
└──────────────────────────────────────────────────────────┘
Hero copy (from the deck): "Ads, without the guesswork._" Subline: "Roam turns a photo of your product into ads for Instagram, TikTok and YouTube, publishes them once you say yes, and writes the next one based on what actually happened."
Primary CTA "Start roaming", secondary "See it work" (outline).
Grouping the differentiators into 5 cards: Reads your product (vision on the actual media) · Writes platform-native ads (hooks, captions, scripts) · Renders real ad images (your photo, composited) · Learns from outcomes (measured, not guessed) · You're in control (one approval, daily cap, kill switch).
The hero card shows a short agent run, for example read the brief / look at the media: "a dark gray cylinder with a gold ring" / write the ads: 4 creatives across 2 platforms / render: 4 ad images ready to review.
App shell
┌────────────────────────────────────────────────────────────┐
│ [roam]  [ Agent | Results ]        model · kill · settings │
├────────────────────────────────────────────────────────────┤
│                                                            │
│   Drop a product photo here, or say what you are selling.  │
│                                                            │
│   ✓ Read the brief        AeroPress Go travel coffee press │
│   ✓ Look at the media     A stylized vector illustration... │
│   ✓ Write the ads         4 creatives across 2 platforms    │
│   ✓ Render the ad image   4 ad images ready to review       │
│   ○ Publish               Waiting for your approval        │
│                                                            │
│   ┌ Instagram · draft · v1 ────────────────────────────┐   │
│   │ [rendered ad image]  hook (editable)              │   │
│   │                     caption (editable)             │   │
│   │                     #hashtags                     │   │
│   │                     Why: ...                       │   │
│   │ [Approve] [9:16] [1:1] [PNG] [Publish]            │   │
│   └────────────────────────────────────────────────────┘   │
│                                                            │
│   4 ads ready. Review them, then publish in one go.       │
│   [ Approve & publish all ]                                │
│                                                            │
│   Anything else about BrewCraft?              [ Run agent ]│
└────────────────────────────────────────────────────────────┘
  There is no sidebar and no chat thread. The header carries the only
  navigation: Agent, Results, the active model, the kill switch and settings.
The step trail is the agent's narration. Each step is one line: a status mark,
a short label, and one sentence of detail. It grows downward as the agent
works, exactly in the order the work happens.
The agent's card for a product is the visual center of the canvas: what it
saw, what it wrote, and the rendered ad image, in that order.
The approval gate is a single action, not a list of decisions. "Approve &
publish all" is the loudest button on the screen when drafts are ready.
Mobile: the canvas stacks, the step trail stays above the composer, and the
approval action stays pinned to the bottom. Touch targets are at least 44px.
States
State	Pattern
Empty	Pixel-font title "Drop a product photo" + one line of guidance + the drop zone
Working	Step label + .roam-cursor, e.g. "Reading the product shot_"
Paused	Not used. The agent runs one job at a time and stops at the approval gate.
Awaiting approval	The gate row appears in the step trail, and the approval button turns loud
Error	What happened, what Roam did about it, a Retry button. No apologies.

Microcopy: "Approve & publish all", "Render 9:16", "Download PNG", "New product". Same verb everywhere an action appears; the toast after a publish says "Published 4 ads".

9. Snappy UX rules

Budgets

UI response to any click or keypress: under 100ms. Use optimistic updates for approve, reject, pause and resume, and roll back with a toast on failure.
First streamed token or first step chip within 1s of sending. Show the step ("Reading the product shot…") before the model finishes thinking.
Skeletons only after 300ms. No full-page spinners. Agent work uses the _ cursor.
Route changes feel instant: prefetch links, keep the Results view mounted, preserve scroll and the composer draft.
Marketing page: first-load JS under 180 KB gzipped, no layout shift (fonts via next/font), logo as inline or img SVG.

Keyboard

Keys	Action
⌘K	command palette (new product, switch view, toggle theme)
/	focus the composer
⌘⏎	run the agent
A	approve the focused ad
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