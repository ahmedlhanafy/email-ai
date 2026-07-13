import type { Persona, SeedSpec } from './types'

const HOUR = 3600_000
const DAY = 24 * HOUR

export const persona: Persona = {
  id: 'celebrity',
  label: 'Celebrity / Public Figure',
  blurb: 'Manager and agent, brand deals, press requests, event invites, fan mail, and PR.',
  family: 'google',
  profile: {
    email: 'maya@mayasol.com',
    displayName: 'Maya Sol',
    aliases: ['maya@mayasol.com', 'team@mayasol.com']
  },
  signature: 'Maya'
}

export const messages: SeedSpec[] = [
  // ===== THREAD: brand-deal negotiation (Lunaire fragrance) =====
  {
    id: 'celebrity-1',
    thread: 'celebrity-t-1',
    fromName: 'Priya Nandakumar',
    fromEmail: 'priya@lunaire-paris.com',
    subject: 'Lunaire x Maya Sol — Fall fragrance campaign proposal',
    snippet: 'We would love Maya as the face of our new scent',
    body: 'Dear Maya and team,\n\nLunaire Paris would be honored to have Maya front our Fall "Nuit Solaire" fragrance launch. We are proposing a global campaign: one print shoot in Paris (2 days), three :30 video spots, and four months of social.\n\nOur opening offer is $1.4M, exclusivity in fragrance category for 12 months. Shoot window is Sept 15-22.\n\nCould we set up a call this week to walk through deliverables and usage?\n\nWarmly,\nPriya Nandakumar\nVP Talent Partnerships, Lunaire Paris',
    agoMs: 9 * DAY,
    isRead: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-2',
    thread: 'celebrity-t-1',
    fromName: 'Devon Marsh',
    fromEmail: 'devon@marshtalent.com',
    subject: 'Re: Lunaire x Maya Sol — Fall fragrance campaign proposal',
    snippet: 'Reviewing the offer — usage and exclusivity need work',
    body: 'Hi Priya,\n\nThanks, this is exciting and Maya loves the brand. A few things before we book a call:\n\n1) $1.4M is light for global + 12mo exclusivity. We are at $2.1M for this scope.\n2) Fragrance-only exclusivity is fine; we cannot block adjacent beauty.\n3) Paris shoot dates work but we need a private security detail line item.\n\nMaya, copying you — happy with these terms as a starting point?\n\nDevon\nMarsh Talent Management',
    agoMs: 8 * DAY,
    isRead: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-3',
    thread: 'celebrity-t-1',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Devon Marsh',
    toEmail: 'devon@marshtalent.com',
    subject: 'Re: Lunaire x Maya Sol — Fall fragrance campaign proposal',
    snippet: 'Yes to all three. Push on creative approval too',
    body: 'Devon — yes to all three, terms look right.\n\nOne add: I want creative/final-cut approval on the video spots and veto on any AI-altered imagery. That is non-negotiable for me after the last campaign.\n\nLove the brand, want to make this work. Let me know what they come back with.\n\nMaya',
    agoMs: 7 * DAY + 14 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-4',
    thread: 'celebrity-t-1',
    fromName: 'Priya Nandakumar',
    fromEmail: 'priya@lunaire-paris.com',
    subject: 'Re: Lunaire x Maya Sol — Fall fragrance campaign proposal',
    snippet: 'We can move to $1.85M — need your decision by Friday',
    body: 'Devon, Maya,\n\nWe heard you. Revised: $1.85M, fragrance-only exclusivity, security covered, and Maya gets creative approval plus a no-AI-imagery clause. That is our best and final.\n\nLegal needs a verbal yes by Friday to hold the Sept 15 Paris studio booking — it goes back into rotation Monday.\n\nCan you confirm by EOD Friday?\n\nPriya',
    agoMs: 20 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['IMPORTANT']
  },

  // ===== THREAD: press interview scheduling =====
  {
    id: 'celebrity-5',
    thread: 'celebrity-t-2',
    fromName: 'Hollis Granger',
    fromEmail: 'hgranger@theatlanticwave.com',
    subject: 'Interview request — cover feature, October issue',
    snippet: 'Would Maya sit for an in-person profile next week?',
    body: 'Hello,\n\nI write for The Atlantic Wave and we would love Maya for our October cover — a long-form profile around the new record and the foundation work.\n\nWe would need roughly 90 minutes, ideally in-person in LA, plus a photo session. Our deadline means we would need to tape the week of June 16.\n\nIs there any availability? Happy to work around her schedule entirely.\n\nBest,\nHollis Granger',
    agoMs: 5 * DAY,
    isRead: true,
    labels: ['IMPORTANT', 'CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-6',
    thread: 'celebrity-t-2',
    fromName: 'Sasha Boone',
    fromEmail: 'sasha@boonepr.com',
    subject: 'Re: Interview request — cover feature, October issue',
    snippet: 'This is a great get — proposing Tuesday the 17th',
    body: 'Hi Hollis,\n\nSasha here, Maya\'s publicist. We love The Atlantic Wave and would like to do this. Proposing Tuesday June 17, 2pm at the Highland studio, with the photo session right after.\n\nGround rules: record and foundation are on the table; we keep personal/relationship questions off. I will send a short topic sheet.\n\nMaya, does the 17th work for you?\n\nSasha Boone\nBoone PR',
    agoMs: 4 * DAY + 6 * HOUR,
    isRead: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-7',
    thread: 'celebrity-t-2',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Sasha Boone',
    toEmail: 'sasha@boonepr.com',
    subject: 'Re: Interview request — cover feature, October issue',
    snippet: 'The 17th works. Confirm and lock the studio',
    body: 'Sasha — the 17th at 2 works. Let\'s lock it.\n\nPlease make sure the topic sheet is clear about the off-limits stuff up front so we are not negotiating it in the room.\n\nMaya',
    agoMs: 3 * DAY + 20 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ===== THREAD: tour-date confirmation =====
  {
    id: 'celebrity-8',
    thread: 'celebrity-t-3',
    fromName: 'Marcus Tan',
    fromEmail: 'marcus@apexbooking.com',
    subject: 'Solstice Tour — three holds to confirm',
    snippet: 'Need a decision on Austin, Denver, Seattle holds',
    body: 'Maya / team,\n\nThe routing is coming together. I have soft holds I can flip to confirmed if you approve:\n\n- Austin, Moody Center — Oct 3\n- Denver, Ball Arena — Oct 6\n- Seattle, Climate Pledge — Oct 9\n\nHolds expire Wednesday. Denver is the only date I am nervous about (competing show in market). Want my read before you decide?\n\nMarcus Tan\nApex Booking',
    agoMs: 4 * DAY,
    isRead: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-9',
    thread: 'celebrity-t-3',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Marcus Tan',
    toEmail: 'marcus@apexbooking.com',
    subject: 'Re: Solstice Tour — three holds to confirm',
    snippet: 'Confirm Austin and Seattle. Hold Denver one more day',
    body: 'Marcus — confirm Austin and Seattle now.\n\nFor Denver, give me your honest read on the competing show before I commit. If you think we soften under 70% sold, let\'s pass and add a Phoenix night instead.\n\nMaya',
    agoMs: 3 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-10',
    thread: 'celebrity-t-3',
    fromName: 'Marcus Tan',
    fromEmail: 'marcus@apexbooking.com',
    subject: 'Re: Solstice Tour — three holds to confirm',
    snippet: 'Austin + Seattle confirmed. My read on Denver inside',
    body: 'Done — Austin (Oct 3) and Seattle (Oct 9) are confirmed and going to the venues now.\n\nDenver: the competing show is a country bill, different audience, so I think we hold up fine — projecting 78% in the first onsale week. My vote is keep it. But hold expires tomorrow 5pm, so I need your final word by then.\n\nMarcus',
    agoMs: 18 * HOUR,
    isRead: false,
    labels: ['IMPORTANT']
  },

  // ===== THREAD: PR situation to get ahead of =====
  {
    id: 'celebrity-11',
    thread: 'celebrity-t-4',
    fromName: 'Sasha Boone',
    fromEmail: 'sasha@boonepr.com',
    subject: 'Heads up — a story is forming, need 15 min today',
    snippet: 'A blog is running a misquote from the Berlin show',
    body: 'Maya — calling your cell but flagging here too.\n\nA mid-size outlet is about to run a piece that pulls a line from the Berlin show out of context and frames it as a political statement. It is not accurate, but it will get picked up.\n\nI have a holding statement drafted and a plan to get our own clip out first. I need 15 minutes with you today to approve the wording before they publish tonight.\n\nCan you call me?\n\nSasha',
    agoMs: 11 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-12',
    thread: 'celebrity-t-4',
    fromName: 'Sasha Boone',
    fromEmail: 'sasha@boonepr.com',
    subject: 'Re: Heads up — a story is forming, need 15 min today',
    snippet: 'Draft statement attached — approve or edit by 4pm',
    body: 'Here is the holding statement for your sign-off:\n\n"Maya\'s remarks in Berlin were about the joy of live music bringing people together, and have been taken out of context. She stands by the warmth of that night and her fans."\n\nIf you are good with this as-is, just reply "approved." Any edits, send them my way. I want this out before 4pm PT.\n\nSasha',
    agoMs: 9 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['IMPORTANT']
  },

  // ===== THREAD: charity / foundation ask =====
  {
    id: 'celebrity-13',
    thread: 'celebrity-t-5',
    fromName: 'Eleanor Quist',
    fromEmail: 'eleanor@brightnotefoundation.org',
    subject: 'Brightnote gala — would you headline the benefit?',
    snippet: 'A three-song set would transform the night',
    body: 'Dear Maya,\n\nBrightnote\'s music-education benefit is November 14 in New York. We place instruments in under-resourced schools, and last year your message of support raised $300k.\n\nThis year we would be moved if you would perform a short three-song set. It would, candidly, double our table sales.\n\nNo pressure on a fee — we would cover travel and a donation in your name. Could we talk?\n\nWith gratitude,\nEleanor Quist, Brightnote Foundation',
    agoMs: 6 * DAY,
    isRead: true
  },
  {
    id: 'celebrity-14',
    thread: 'celebrity-t-5',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Eleanor Quist',
    toEmail: 'eleanor@brightnotefoundation.org',
    subject: 'Re: Brightnote gala — would you headline the benefit?',
    snippet: 'In principle yes — checking the tour calendar',
    body: 'Eleanor — this is exactly the work I care about, so my answer is a heartfelt yes in principle.\n\nNov 14 is close to the tour, so let me have Devon check the calendar against routing. If we can make it work logistically, I am in, and I would rather we put any "fee" straight into instruments.\n\nWill come back this week.\n\nMaya',
    agoMs: 5 * DAY + 8 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ===== THREAD: stylist / styling for the campaign =====
  {
    id: 'celebrity-15',
    thread: 'celebrity-t-6',
    fromName: 'Rune Delgado',
    fromEmail: 'rune@runedelgadostudio.com',
    subject: 'Fittings for the Paris shoot + tour wardrobe',
    snippet: 'Holding two fitting days before you fly',
    body: 'Maya love,\n\nFor the Lunaire Paris shoot I want a fitting before you fly — proposing the 11th or 12th at my studio. I am pulling three looks: one liquid-gold gown, one tailored suit, one off-duty.\n\nSeparately, tour wardrobe needs a first fitting too. Can we do both in one day to save you the trips?\n\nWhich day works?\n\nRune',
    agoMs: 3 * DAY,
    isRead: false,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-16',
    thread: 'celebrity-t-6',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Rune Delgado',
    toEmail: 'rune@runedelgadostudio.com',
    subject: 'Re: Fittings for the Paris shoot + tour wardrobe',
    snippet: 'The 12th, both in one day. No corsets this time',
    body: 'Rune — the 12th, let\'s do both in one day.\n\nOne rule for tour: I have to be able to actually move and breathe for two hours, so no corsetry this run. Love the liquid-gold idea for Paris though.\n\nMaya',
    agoMs: 2 * DAY + 12 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ===== THREAD: A&R / record label single =====
  {
    id: 'celebrity-17',
    thread: 'celebrity-t-7',
    fromName: 'Theo Castellano',
    fromEmail: 'theo@verdantrecords.com',
    subject: 'Single choice — we need to lock by Monday',
    snippet: 'Marketing wants "Glasshouse," I still hear "Undertow"',
    body: 'Maya,\n\nWe have to lock the lead single Monday to hit the rollout calendar. Marketing is pushing "Glasshouse" for streaming, but creatively I still believe "Undertow" is the statement song.\n\nI do not want to pick this without you. Can you give me a decision by Monday, or 20 minutes to talk it through this weekend?\n\nTheo Castellano\nA&R, Verdant Records',
    agoMs: 2 * DAY + 2 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-18',
    thread: 'celebrity-t-7',
    fromName: 'Theo Castellano',
    fromEmail: 'theo@verdantrecords.com',
    subject: 'Re: Single choice — we need to lock by Monday',
    snippet: 'Sending you both masters again, one more listen',
    body: 'Sent both final masters to your drive — "Undertow" v7 and "Glasshouse" v9.\n\nGive each one more honest listen on real speakers and tell me where your gut lands. Whatever you pick, I will get fully behind it with the team. Just need it Monday morning.\n\nTheo',
    agoMs: 26 * HOUR,
    isRead: false,
    labels: ['IMPORTANT']
  },

  // ===== THREAD: business manager / finance =====
  {
    id: 'celebrity-19',
    thread: 'celebrity-t-8',
    fromName: 'Gloria Beaumont',
    fromEmail: 'gloria@beaumontbusinessmgmt.com',
    subject: 'Q2 statements + the LLC paperwork that needs your signature',
    snippet: 'Two documents need a wet signature before the 15th',
    body: 'Maya,\n\nQ2 numbers attached — touring merch outperformed projection by 22%, which is wonderful.\n\nTwo action items: (1) the new touring LLC operating agreement needs your signature before June 15 or we delay the merch vendor payouts, and (2) please approve the revised quarterly charitable distribution of $50k to Brightnote.\n\nCan you sign and approve this week?\n\nGloria Beaumont, CPA',
    agoMs: 2 * DAY + 18 * HOUR,
    isRead: false,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-20',
    thread: 'celebrity-t-8',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Gloria Beaumont',
    toEmail: 'gloria@beaumontbusinessmgmt.com',
    subject: 'Re: Q2 statements + the LLC paperwork that needs your signature',
    snippet: 'Will sign Thursday. Approve the Brightnote distribution',
    body: 'Gloria — approve the $50k Brightnote distribution, that one is easy.\n\nI will sign the LLC agreement Thursday when I am back in the office; please have the assistant put the physical copy on my desk. Great Q2, thank you for steering it.\n\nMaya',
    agoMs: 2 * DAY + 1 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ===== Single action-needed items =====
  {
    id: 'celebrity-21',
    thread: 'celebrity-t-9',
    fromName: 'Devon Marsh',
    fromEmail: 'devon@marshtalent.com',
    subject: 'Verve Athletic wants you — decision needed by Wed',
    snippet: 'Two-year ambassador deal, but it conflicts with Lunaire?',
    body: 'Maya — Verve Athletic came in hot: $900k/yr, two years, global ambassador. It is a great brand and a clean fit for the tour-fitness story.\n\nThe catch: their morality clause is aggressive and there may be a category overlap with a Lunaire "beauty adjacency." I need your gut on whether you even want athletic-wear before I dig into the legal conflict.\n\nCan you tell me yes/no/maybe by Wednesday?\n\nDevon',
    agoMs: 16 * HOUR,
    isRead: false,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-22',
    thread: 'celebrity-t-10',
    fromName: 'Naomi Frost',
    fromEmail: 'naomi@frostcreative.com',
    subject: 'Album art — final round, your pick by tomorrow',
    snippet: 'Three covers attached, need the one by EOD tomorrow',
    body: 'Maya,\n\nThree final cover directions attached: the desert horizon, the close-up portrait, and the abstract gold. Press deadline for the vinyl plant is firm.\n\nI need your single pick by end of day tomorrow or we lose the vinyl pressing slot and push the release two weeks. Which one speaks to you?\n\nNaomi Frost\nFrost Creative',
    agoMs: 22 * HOUR,
    isRead: false,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-23',
    thread: 'celebrity-t-11',
    fromName: 'Camille Ortega',
    fromEmail: 'camille@mayasol.com',
    subject: 'Your week — three things only you can decide',
    snippet: 'Lunaire Friday, single Monday, Verve Wednesday',
    body: 'Morning Maya,\n\nQuick triage of what is sitting on you this week, in deadline order:\n\n1) Lunaire final yes — Friday (Priya holds the studio).\n2) Verve yes/no/maybe — Wednesday (Devon).\n3) Lead single pick — Monday (Theo).\n4) Denver tour hold — tomorrow 5pm (Marcus).\n\nEverything else I can run. Want me to book a 30-min "decisions" block tomorrow morning?\n\nCamille',
    agoMs: 7 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['IMPORTANT']
  },
  {
    id: 'celebrity-24',
    thread: 'celebrity-t-12',
    fromName: 'Jamal Whitfield',
    fromEmail: 'jamal@summitfest.com',
    subject: 'Summit Fest headline offer — exclusive window closing',
    snippet: 'Saturday headline, but we need exclusivity for the region',
    body: 'Maya / team,\n\nWe would love Maya to headline Summit Fest Saturday Aug 23. Offer is $1.1M plus production.\n\nThe ask: a 90-day regional radius clause (no other shows within 150 miles). That bumps against a possible San Diego date.\n\nWe can only hold the headline slot until next Tuesday. Can the team weigh in this week?\n\nJamal Whitfield, Summit Fest',
    agoMs: 1 * DAY + 10 * HOUR,
    isRead: false,
    labels: ['IMPORTANT']
  },

  // ===== Awaiting reply (persona sent, waiting) =====
  {
    id: 'celebrity-25',
    thread: 'celebrity-t-13',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Devon Marsh',
    toEmail: 'devon@marshtalent.com',
    subject: 'Can we revisit the Tokyo leg?',
    snippet: 'Asked Devon to model adding two Tokyo nights',
    body: 'Devon — I keep coming back to Tokyo. Can you and Marcus model adding two nights at the end of the Asia leg and tell me what it does to the budget and my voice rest?\n\nNot committing, just want the numbers. When can you turn that around?\n\nMaya',
    agoMs: 2 * DAY + 20 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'celebrity-26',
    thread: 'celebrity-t-14',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Sasha Boone',
    toEmail: 'sasha@boonepr.com',
    subject: 'Late-night booking — still a yes?',
    snippet: 'Following up on the Corden-style late night slot',
    body: 'Sasha — circling back on the late-night performance slot we discussed. Is that still on the table for the release week, and do they want the single or a deep cut?\n\nLet me know where it landed.\n\nMaya',
    agoMs: 4 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'celebrity-27',
    thread: 'celebrity-t-15',
    fromName: 'Maya Sol',
    fromEmail: 'maya@mayasol.com',
    toName: 'Gloria Beaumont',
    toEmail: 'gloria@beaumontbusinessmgmt.com',
    subject: 'Studio purchase — where did we land?',
    snippet: 'Waiting on the numbers for the home studio buildout',
    body: 'Gloria — did the home-studio buildout estimate come back from the contractor? I want to compare buying versus the monthly rental we are bleeding on.\n\nNo rush this week, but it is on my mind.\n\nMaya',
    agoMs: 6 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ===== Brand-deal proposals (single) =====
  {
    id: 'celebrity-28',
    thread: 'celebrity-t-16',
    fromName: 'Owen Castille',
    fromEmail: 'owen@aurelialux.com',
    subject: 'Aurelia watches — bespoke partnership idea',
    snippet: 'A co-designed timepiece, not just an endorsement',
    body: 'Dear Maya,\n\nAurelia would love something deeper than an endorsement — a co-designed limited timepiece with proceeds to your foundation. We see a strong narrative there.\n\nWe are flexible on fee and would let Maya lead the design language. Could we send a deck and find time with your team?\n\nWarm regards,\nOwen Castille, Aurelia',
    agoMs: 3 * DAY + 16 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-29',
    thread: 'celebrity-t-17',
    fromName: 'Bianca Reyes',
    fromEmail: 'partnerships@fizzwater.co',
    subject: 'Fizz sparkling water — summer activation',
    snippet: 'One-day shoot, big social push, fast turnaround',
    body: 'Hi team,\n\nFizz is launching a summer line and would love Maya for a one-day shoot and a four-week social activation. Budget is $450k, lighthearted tone, very shareable.\n\nWe move fast and could shoot within three weeks. Is Maya open to a beverage partner this summer?\n\nBianca Reyes, Fizz',
    agoMs: 5 * DAY + 10 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-30',
    thread: 'celebrity-t-18',
    fromName: 'Henrik Vossberg',
    fromEmail: 'henrik@nimbusaudio.com',
    subject: 'Nimbus Audio — signature headphone collab',
    snippet: 'Tune a signature pair, royalty on units sold',
    body: 'Maya,\n\nNimbus Audio would love a "tuned by Maya Sol" signature headphone — you shape the sound profile, we handle everything else, and you take a per-unit royalty.\n\nGiven the album, the timing could be beautiful. Could we get 30 minutes with you or Devon?\n\nHenrik Vossberg, Nimbus Audio',
    agoMs: 6 * DAY + 8 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },

  // ===== Newsletters / promotions (with unsubscribe) =====
  {
    id: 'celebrity-31',
    thread: 'celebrity-t-19',
    fromName: 'Billboard Pro',
    fromEmail: 'newsletter@billboardpro.com',
    subject: 'Chart Beat: streaming shifts and the summer release crunch',
    snippet: 'This week in the industry — who moved and why',
    body: 'Your weekly industry digest is here.\n\n- Streaming-to-vinyl conversion hits a new high\n- The crowded August release calendar explained\n- Three rising producers to watch this quarter\n\nRead the full breakdown online.',
    agoMs: 1 * DAY + 6 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://billboardpro.com/unsubscribe?u=mayasol',
      oneClick: true
    }
  },
  {
    id: 'celebrity-32',
    thread: 'celebrity-t-20',
    fromName: 'The Velvet Rope',
    fromEmail: 'digest@velvetrope.media',
    subject: 'Red carpets, deals, and the week in entertainment',
    snippet: 'Who signed what, and the parties worth knowing about',
    body: 'The Velvet Rope weekly.\n\nThis issue: a major streaming bidding war, three brand-talent deals that closed, and the after-parties everyone is talking about. Plus our calendar of awards season dates.\n\nTap through for the full rundown.',
    agoMs: 2 * DAY + 9 * HOUR,
    isRead: true,
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://velvetrope.media/unsub',
      mailto: 'unsubscribe@velvetrope.media',
      mailtoSubject: 'unsubscribe',
      oneClick: false
    }
  },
  {
    id: 'celebrity-33',
    thread: 'celebrity-t-21',
    fromName: 'Lunaire Paris',
    fromEmail: 'news@lunaire-paris.com',
    subject: 'Discover Nuit Solaire — our new fragrance is here',
    snippet: 'A scent of warm amber and night-blooming jasmine',
    body: 'Introducing Nuit Solaire.\n\nWarm amber, night-blooming jasmine, a whisper of gold. Our newest fragrance is available now in boutiques and online. Enjoy complimentary engraving this month.\n\nShop the collection.',
    agoMs: 3 * DAY + 12 * HOUR,
    isRead: false,
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://lunaire-paris.com/preferences',
      oneClick: true
    }
  },
  {
    id: 'celebrity-34',
    thread: 'celebrity-t-22',
    fromName: 'Stagecraft Weekly',
    fromEmail: 'hello@stagecraftweekly.com',
    subject: 'Touring tech: the rigs behind this summer’s biggest shows',
    snippet: 'New automation, LED walls, and stage-safety standards',
    body: 'Stagecraft Weekly, your live-production briefing.\n\nInside: the new automation systems touring this summer, a breakdown of modular LED walls, and updated stage-safety standards every production should adopt.\n\nFull issue online.',
    agoMs: 4 * DAY + 14 * HOUR,
    isRead: true,
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://stagecraftweekly.com/unsubscribe',
      mailto: 'stop@stagecraftweekly.com',
      mailtoSubject: 'unsubscribe me',
      oneClick: false
    }
  },
  {
    id: 'celebrity-35',
    thread: 'celebrity-t-23',
    fromName: 'Rune Delgado Studio',
    fromEmail: 'studio@runedelgadostudio.com',
    subject: 'New season lookbook — archive pieces released',
    snippet: 'A few one-of-one pieces just opened to clients',
    body: 'Our new-season lookbook is live, and we have released a small number of archive one-of-one pieces to studio clients.\n\nView the lookbook and let us know if anything calls to you for an upcoming appearance.',
    agoMs: 5 * DAY + 16 * HOUR,
    isRead: true,
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://runedelgadostudio.com/email/unsub',
      oneClick: true
    }
  },
  {
    id: 'celebrity-36',
    thread: 'celebrity-t-24',
    fromName: 'Backstage Briefing',
    fromEmail: 'editors@backstagebriefing.com',
    subject: 'The week in press: cover stories and the publicity cycle',
    snippet: 'How three artists ran their album press runs',
    body: 'Backstage Briefing for publicists and teams.\n\nThis week we break down three album press runs, what worked, and the new embargo norms outlets are pushing. Plus a short read on managing a misquote before it spreads.\n\nRead more online.',
    agoMs: 7 * DAY + 2 * HOUR,
    isRead: true,
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://backstagebriefing.com/u',
      mailto: 'unsub@backstagebriefing.com',
      mailtoSubject: 'remove',
      oneClick: false
    }
  },

  // ===== Receipts / transactional =====
  {
    id: 'celebrity-37',
    thread: 'celebrity-t-25',
    fromName: 'Aurora Private Air',
    fromEmail: 'bookings@auroraprivateair.com',
    subject: 'Booking confirmed — LAX to CDG, June 13',
    snippet: 'Your charter is confirmed, tail N812MS',
    body: 'Your private charter is confirmed.\n\nLAX (Signature) → CDG (Le Bourget)\nDeparture: June 13, 9:30am PT\nTail: N812MS\nPassengers: 4\nConfirmation: APA-77421\n\nGround transfer is arranged on both ends. Reply to adjust catering.',
    agoMs: 2 * DAY + 5 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-38',
    thread: 'celebrity-t-26',
    fromName: 'Le Meurice',
    fromEmail: 'reservations@lemeurice-paris.com',
    subject: 'Reservation confirmation — Belle Etoile Suite',
    snippet: 'Check-in June 13, four nights, suite confirmed',
    body: 'Madame Sol,\n\nWe are delighted to confirm your reservation.\n\nBelle Etoile Suite\nCheck-in: June 13\nCheck-out: June 17\nConfirmation: LM-2291-MS\n\nYour usual preferences are noted. We look forward to welcoming you.',
    agoMs: 2 * DAY + 7 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-39',
    thread: 'celebrity-t-27',
    fromName: 'Verdant Records Payments',
    fromEmail: 'royalties@verdantrecords.com',
    subject: 'Royalty statement — Q1 deposit processed',
    snippet: 'Your Q1 streaming royalties have been deposited',
    body: 'Royalty payment processed.\n\nPeriod: Q1\nStreaming + sync: deposited to account on file\nStatement reference: VR-RY-0091\n\nA detailed PDF statement is available in your artist portal. Contact royalties@ with questions.',
    agoMs: 8 * DAY + 3 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-40',
    thread: 'celebrity-t-28',
    fromName: 'mayasol.com Security',
    fromEmail: 'no-reply@accounts.mayasol.com',
    subject: 'Password reset confirmation',
    snippet: 'Your account password was changed successfully',
    body: 'This confirms your mayasol.com account password was changed on June 6 at 7:42pm PT from a device in Los Angeles.\n\nIf this was you, no action is needed. If you did not make this change, contact your team\'s IT immediately and we will lock the account.',
    agoMs: 1 * DAY + 22 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-41',
    thread: 'celebrity-t-29',
    fromName: 'Highland Studios',
    fromEmail: 'billing@highlandstudios.com',
    subject: 'Invoice #4471 — studio session block',
    snippet: 'Invoice for the June rehearsal block attached',
    body: 'Invoice #4471\n\nService: Rehearsal Stage A, three-day block\nDates: June 2-4\nAmount due: net 30\n\nPlease remit to the account on file. Thank you for working with Highland Studios.',
    agoMs: 9 * DAY + 6 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },

  // ===== Meeting / calendar invites =====
  {
    id: 'celebrity-42',
    thread: 'celebrity-t-30',
    fromName: 'Devon Marsh',
    fromEmail: 'devon@marshtalent.com',
    subject: 'Invitation: Weekly team sync @ Mon 10:00am PT',
    snippet: 'Standing Monday sync — agenda inside',
    body: 'You are invited: Weekly Team Sync\nWhen: Monday 10:00–10:45am PT\nWhere: Zoom (recurring)\n\nAgenda: single decision, Lunaire status, tour holds, press week. Camille will take notes. Accept or propose a new time.',
    agoMs: 1 * DAY + 4 * HOUR,
    isRead: false,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-43',
    thread: 'celebrity-t-31',
    fromName: 'Sasha Boone',
    fromEmail: 'sasha@boonepr.com',
    subject: 'Invitation: Atlantic Wave cover shoot @ Tue Jun 17, 2:00pm',
    snippet: 'Interview then photo session, Highland studio',
    body: 'You are invited: Atlantic Wave Cover\nWhen: Tuesday June 17, 2:00–5:00pm PT\nWhere: Highland Studio B\n\nInterview 2:00–3:30, photo session 3:30–5:00. Glam call is 12:30. Please accept so I can confirm the writer.',
    agoMs: 3 * DAY + 18 * HOUR,
    isRead: true,
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'celebrity-44',
    thread: 'celebrity-t-32',
    fromName: 'Eleanor Quist',
    fromEmail: 'eleanor@brightnotefoundation.org',
    subject: 'Invitation: Brightnote planning call @ Thu 1:00pm ET',
    snippet: 'Quick call to scope the November benefit set',
    body: 'You are invited: Brightnote Benefit Planning\nWhen: Thursday 1:00–1:30pm ET\nWhere: Phone\n\nWe will scope the three-song set, run-of-show, and travel. Eleanor and our event producer will join. Hope you can make it.',
    agoMs: 4 * DAY + 20 * HOUR,
    isRead: true
  },

  // ===== Social / casual personal =====
  {
    id: 'celebrity-45',
    thread: 'celebrity-t-33',
    fromName: 'Jonah Reyes',
    fromEmail: 'jonah.reyes@gmail.com',
    subject: 'so proud of you',
    snippet: 'Heard the new single leaked a tiny bit — sounds unreal',
    body: 'Maya!!\n\nOk I cannot say where but a tiny bit of the new song reached my ears and I literally got chills. I am so proud of you, you absolute force.\n\nWhen are you in town? Dinner, my treat, no industry talk allowed. Just us.\n\nLove,\nJonah',
    agoMs: 1 * DAY + 12 * HOUR,
    isRead: false,
    labels: ['CATEGORY_SOCIAL']
  },
  {
    id: 'celebrity-46',
    thread: 'celebrity-t-34',
    fromName: 'Mom',
    fromEmail: 'rosa.solano@gmail.com',
    subject: 'Did you eat?',
    snippet: 'Saw a photo of you looking tired, please rest',
    body: 'Mija,\n\nI saw a photo of you online and you look tired. Are you eating? Are you sleeping at all with this tour?\n\nCall me when you can, even two minutes. I made the soup you like and froze some for when you visit.\n\nTe quiero,\nMamá',
    agoMs: 2 * DAY + 16 * HOUR,
    isRead: true,
    isStarred: true,
    labels: ['CATEGORY_SOCIAL']
  },
  {
    id: 'celebrity-47',
    thread: 'celebrity-t-35',
    fromName: 'Tariq Bell',
    fromEmail: 'tariq.bell@gmail.com',
    subject: 'studio jam next week?',
    snippet: 'Got a beat I think is so you, want to mess around?',
    body: 'Yo Maya,\n\nI made something at 2am that is so you it is almost rude. No pressure, no label, just two friends in a room messing around like the old days.\n\nYou free any night next week? I will bring the bad coffee.\n\nTariq',
    agoMs: 5 * DAY + 6 * HOUR,
    isRead: true,
    labels: ['CATEGORY_SOCIAL']
  },

  // ===== Forwarded fan mail =====
  {
    id: 'celebrity-48',
    thread: 'celebrity-t-36',
    fromName: 'Camille Ortega',
    fromEmail: 'camille@mayasol.com',
    subject: 'Fwd: A note from a fan you might want to see',
    snippet: 'Forwarding one fan letter that stood out this week',
    body: 'Maya — out of the hundreds this week, this one stopped me.\n\n"Your song got me through chemo. I played it every infusion. I am cancer-free now and I danced to it in my kitchen. Thank you for the company you didn\'t know you were keeping." — Dana, 34, Ohio.\n\nNo action needed, just thought you should see the good.\n\nCamille',
    agoMs: 1 * DAY + 8 * HOUR,
    isRead: false,
    labels: ['CATEGORY_SOCIAL']
  },

  // ===== FYI / informational updates =====
  {
    id: 'celebrity-49',
    thread: 'celebrity-t-37',
    fromName: 'Camille Ortega',
    fromEmail: 'camille@mayasol.com',
    subject: 'FYI — your week at a glance',
    snippet: 'Glam, fittings, Paris travel, and one quiet day',
    body: 'Just an FYI on the shape of your week:\n\n- Wed: Fizz hold (tentative)\n- Thu: sign LLC docs at office\n- Fri: Rune fitting moved to the 12th\n- Sat: protected quiet day, nothing booked\n\nNo replies needed, just so nothing surprises you.\n\nCamille',
    agoMs: 13 * HOUR,
    isRead: false
  },
  {
    id: 'celebrity-50',
    thread: 'celebrity-t-38',
    fromName: 'Marcus Tan',
    fromEmail: 'marcus@apexbooking.com',
    subject: 'FYI — Austin onsale beat projection day one',
    snippet: 'Austin is at 64% sold already, strong signal',
    body: 'Quick FYI, no action: Austin onsale is at 64% sold on day one, well ahead of model. Good sign for the routing.\n\nWill keep you posted as Seattle goes up Friday.\n\nMarcus',
    agoMs: 10 * HOUR,
    isRead: false
  },
  {
    id: 'celebrity-51',
    thread: 'celebrity-t-39',
    fromName: 'Sasha Boone',
    fromEmail: 'sasha@boonepr.com',
    subject: 'FYI — the Berlin story fizzled',
    snippet: 'Our clip got ahead of it, no pickup',
    body: 'Good news to close the loop: our clip got out first and the misquote story got almost no pickup. Two outlets even ran our version.\n\nNothing for you to do — just wanted you to sleep easy on it.\n\nSasha',
    agoMs: 5 * HOUR,
    isRead: false
  },

  // ===== Archive =====
  {
    id: 'celebrity-52',
    thread: 'celebrity-t-40',
    fromName: 'Verdant Records',
    fromEmail: 'theo@verdantrecords.com',
    subject: 'Final mixes approved — thank you',
    snippet: 'All twelve tracks signed off, congrats',
    body: 'Maya — all twelve final mixes are approved and locked. It is a record to be proud of.\n\nArchiving this thread; mastering moves to its own chain. Enjoy a moment of quiet before the rollout chaos.\n\nTheo',
    agoMs: 12 * DAY,
    isRead: true,
    folder: 'archive'
  },
  {
    id: 'celebrity-53',
    thread: 'celebrity-t-41',
    fromName: 'Aurora Private Air',
    fromEmail: 'bookings@auroraprivateair.com',
    subject: 'Trip completed — NYC to LAX',
    snippet: 'Thanks for flying, trip summary attached',
    body: 'Your trip from Teterboro to LAX is complete. We hope it was smooth.\n\nA summary and any incidentals are in your portal. Thank you for flying Aurora Private Air; we look forward to your next trip.',
    agoMs: 13 * DAY,
    isRead: true,
    folder: 'archive',
    labels: ['CATEGORY_UPDATES']
  },

  // ===== Spam =====
  {
    id: 'celebrity-54',
    thread: 'celebrity-t-42',
    fromName: 'VIP Crypto Rewards',
    fromEmail: 'rewards@vip-crypto-airdrop.biz',
    subject: 'Maya, you have been selected for a $250,000 celebrity airdrop!!!',
    snippet: 'Claim your exclusive token allocation now',
    body: 'CONGRATULATIONS MAYA SOL!!!\n\nYou have been hand-selected for our EXCLUSIVE celebrity token airdrop worth $250,000. Simply connect your wallet and verify your identity to CLAIM NOW before the window closes in 24 hours!!!\n\nThis is a once-in-a-lifetime opportunity. ACT FAST.',
    agoMs: 1 * DAY + 16 * HOUR,
    isRead: false,
    folder: 'spam',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://vip-crypto-airdrop.biz/optout',
      oneClick: false
    }
  },
  {
    id: 'celebrity-55',
    thread: 'celebrity-t-43',
    fromName: 'Talent Booking Dept',
    fromEmail: 'booking@global-events-payouts.info',
    subject: 'URGENT: Confirm your $80,000 appearance fee wire',
    snippet: 'We need your bank details to release the deposit',
    body: 'Dear Artist,\n\nWe represent a private event and have approved an $80,000 appearance fee for you. To release the deposit, kindly reply with your full bank routing and account details and a copy of your ID.\n\nThis offer is time-sensitive and confidential. Respond within 12 hours.',
    agoMs: 3 * DAY + 9 * HOUR,
    isRead: false,
    folder: 'spam'
  }
]
